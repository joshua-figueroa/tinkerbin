#!/usr/bin/env python3
"""Operate the hosted Compose stacks without sourcing or printing their env files."""

import fcntl
import hashlib
import json
import os
import re
import secrets
import socket
import stat
import subprocess
import sys
from datetime import datetime, timezone
from functools import partial
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[2]
STATE = Path.home() / ".local/state/tinkerbin"
DEV_PROJECT = "tinkerbin-dev-hosted"
PROD_PROJECT = "tinkerbin-trial"
DEV_IMAGE = f"{DEV_PROJECT}:local"
DEV_HOST = "localhost:18443"
DATABASE = "tinkerbin_trial"
DATABASE_ROLES = {
    "migrator": ("migration", "migrate"),
    "runtime": ("runtime", "app"),
    "cleanup": ("cleanup", "expiry"),
}
PASSWORD_KEYS = ["TINKERBIN_POSTGRES_ADMIN_PASSWORD"] + [
    f"TINKERBIN_{role.upper()}_PASSWORD" for role in DATABASE_ROLES
]
ENV_KEYS = {
    "TINKERBIN_HOSTED_IMAGE",
    "TINKERBIN_TRIAL_HOST",
    "TINKERBIN_SOURCE_URL",
    "TINKERBIN_ACME_EMAIL",
    "TINKERBIN_HOSTED_FRITZING_DIR",
    "TINKERBIN_WORKSHOP_READ_ONLY",
    *PASSWORD_KEYS,
    *(f"TINKERBIN_HOSTED_{name.upper()}_URL" for name, _ in DATABASE_ROLES.values()),
}


class OperationError(Exception):
    pass


def outside_checkout(path):
    path = path.expanduser().resolve()
    if path.is_relative_to(ROOT):
        raise OperationError("Hosted credentials, state and backups must be outside the checkout.")
    return path


def private_directory(path):
    path = outside_checkout(path)
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.stat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise OperationError(f"Use an operator-owned directory with mode 700 at {path}.")
    return path


def read_env(path):
    path = outside_checkout(path)
    if not path.exists():
        raise OperationError(f"Missing hosted environment file at {path}.")
    descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(descriptor, encoding="utf-8") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise OperationError(f"Use an operator-owned regular file with mode 600 at {path}.")
        contents = file.read()
    for number, line in enumerate(contents.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = re.match(r"\s*(?:export\s+)?([A-Za-z_][A-Za-z_0-9]*)\s*[=:]", line)
        if not match or match[1] not in ENV_KEYS:
            raise OperationError(f"Use an assignment from deploy/hosted/env.example on env file line {number}.")
    return contents


def local_env(path, run):
    volumes = run(["docker", "volume", "ls", "--quiet"], stdout=subprocess.PIPE, text=True)
    if f"{DEV_PROJECT}_hosted-postgres" in volumes.stdout.splitlines():
        raise OperationError(f"Restore {path} to reuse the existing local hosted database.")
    values = {
        "TINKERBIN_HOSTED_IMAGE": DEV_IMAGE,
        "TINKERBIN_TRIAL_HOST": DEV_HOST,
        "TINKERBIN_SOURCE_URL": "https://github.com/joshua-figueroa/tinkerbin",
        "TINKERBIN_ACME_EMAIL": "dev@example.invalid",
        "TINKERBIN_POSTGRES_ADMIN_PASSWORD": secrets.token_hex(24),
    }
    for role, (name, _) in DATABASE_ROLES.items():
        password = secrets.token_hex(24)
        values[f"TINKERBIN_{role.upper()}_PASSWORD"] = password
        values[f"TINKERBIN_HOSTED_{name.upper()}_URL"] = (
            f"postgres://tinkerbin_host_{role}:{password}@postgres:5432/{DATABASE}?sslmode=disable"
        )
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent) as file:
        file.writelines(f"{key}={value}\n" for key, value in values.items())
        file.flush()
        os.fsync(file.fileno())
        os.link(file.name, path)


def database_url_matches(url, role, password):
    if any(char.isspace() or ord(char) < 32 for char in url):
        return False
    try:
        address = urlsplit(url)
        return (
            address.scheme in ("postgres", "postgresql")
            and address.netloc.rsplit("@", 1)[-1] in ("postgres", "postgres:5432")
            and address.username == f"tinkerbin_host_{role}"
            and address.password is not None
            and re.search(r"%(?![0-9a-fA-F]{2})", address.password) is None
            and unquote(address.password, errors="strict") == password
            and address.path == f"/{DATABASE}"
            and address.query == "sslmode=disable"
            and not address.fragment
        )
    except ValueError:
        return False


def validate_config(config, project, local):
    if (
        config["name"] != project
        or config["volumes"]["hosted-postgres"]["name"] != f"{project}_hosted-postgres"
    ):
        raise OperationError("Unexpected hosted project or database volume. Check the Compose files.")
    services = config["services"]
    app = services["app"]["environment"]
    caddy = services["caddy"]["environment"]
    postgres = services["postgres"]["environment"]
    ports = {
        (name, port.get("host_ip", ""), str(port["published"]), port["target"], port["protocol"])
        for name, service in services.items()
        for port in service.get("ports", [])
    }
    expected_ports = (
        {("caddy", "127.0.0.1", "18443", 18443, "tcp")} if local
        else {("caddy", "", str(port), port, "tcp") for port in (80, 443)}
    )
    if ports != expected_ports:
        raise OperationError("Unexpected hosted port mappings. Check the Compose files.")

    host = caddy["TINKERBIN_TRIAL_HOST"]
    dns_label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
    public_host = rf"(?:{dns_label}\.)+[a-z][a-z0-9-]*[a-z0-9]"
    if local:
        valid_host = host == DEV_HOST
    else:
        valid_host = re.fullmatch(public_host, host) and not host.endswith(".localhost")
    if not valid_host or app["TINKERBIN_HOSTED_ORIGIN"] != f"https://{host}":
        raise OperationError("Check TINKERBIN_TRIAL_HOST. Production needs a DNS hostname without a port.")
    if not re.fullmatch(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+", caddy["TINKERBIN_ACME_EMAIL"]):
        raise OperationError("TINKERBIN_ACME_EMAIL must be a valid ACME contact address.")

    source = app["TINKERBIN_SOURCE_URL"]
    try:
        address = urlsplit(source)
        valid_source = (
            address.scheme == "https" and address.hostname and address.username is None
            and (address.port is None or address.port > 0)
            and not any(char.isspace() or ord(char) < 32 for char in source)
        )
    except ValueError:
        valid_source = False
    if not valid_source:
        raise OperationError("TINKERBIN_SOURCE_URL must be an HTTPS URL without credentials.")
    if app["TINKERBIN_WORKSHOP_READ_ONLY"] not in ("true", "false"):
        raise OperationError("TINKERBIN_WORKSHOP_READ_ONLY must be true or false.")

    passwords = [postgres["POSTGRES_PASSWORD"], *(postgres[key] for key in PASSWORD_KEYS[1:])]
    if any(not password.strip() for password in passwords) or len(set(passwords)) != len(passwords):
        raise OperationError("Set four distinct hosted database passwords.")
    for role, (name, service) in DATABASE_ROLES.items():
        url = services[service]["environment"]["DATABASE_URL"]
        if not database_url_matches(url, role, postgres[f"TINKERBIN_{role.upper()}_PASSWORD"]):
            raise OperationError(f"Check TINKERBIN_HOSTED_{name.upper()}_URL against deploy/hosted/env.example.")

    image = services["app"]["image"]
    image_name = r"[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*"
    image_ref = rf"(?:(?:{image_name})(?::[0-9]+)?/)?(?:{image_name}/)*{image_name}(?::[\w][\w.-]{{0,127}})?"
    reserved = {"tinkerbin-dev-hosted", "postgres", "caddy"}
    if local:
        valid_image = image == DEV_IMAGE
    else:
        valid_image = (
            re.fullmatch(image_ref, image, re.ASCII)
            and image.rsplit("/", 1)[-1].split(":")[0] not in reserved
        )
    if not valid_image:
        raise OperationError("TINKERBIN_HOSTED_IMAGE must be a buildable tag dedicated to this stack.")
    return image


def validate_library(config):
    library = next(
        volume for volume in config["services"]["app"]["volumes"]
        if volume["target"] == "/app/data/fritzing-parts"
    )
    if library["type"] != "bind" or not library.get("read_only") or not Path(library["source"]).is_dir():
        raise OperationError("The hosted Fritzing library must be an existing directory mounted read-only.")


def local_port_available(compose):
    caddy = compose("ps", "--status", "running", "--quiet", "caddy", stdout=subprocess.PIPE, text=True)
    if caddy.stdout.strip():
        return
    with socket.socket() as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            listener.bind(("127.0.0.1", 18443))
        except OSError:
            raise OperationError(
                "127.0.0.1:18443 is unavailable. If another hosted stack is running there, stop it first."
            ) from None


def backup(compose, directory):
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    with NamedTemporaryFile(dir=directory, prefix=f"tinkerbin-trial-{timestamp}-", suffix=".partial") as file:
        try:
            compose(
                "exec", "-T", "postgres", "sh", "-ec",
                'PGPASSWORD="$POSTGRES_PASSWORD" pg_dump --no-password --format=custom '
                '--host=127.0.0.1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"',
                stdout=file, stderr=subprocess.DEVNULL,
            )
        except subprocess.CalledProcessError:
            raise OperationError(
                "Hosted database backup failed. Check that production Postgres is running and accessible."
            ) from None
        file.seek(0)
        if file.read(5) != b"PGDMP":
            raise OperationError("Hosted database backup did not produce a PostgreSQL custom-format archive.")
        os.fsync(file.fileno())
        output = Path(file.name).with_suffix(".dump")
        os.link(file.name, output)
    print(f"Hosted database backup saved to {output}", flush=True)


def operate(action, state):
    local = action.startswith("dev-hosted")
    project = DEV_PROJECT if local else PROD_PROJECT
    environment = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("TINKERBIN_", "COMPOSE_"))
    }
    environment["TINKERBIN_CADDYFILE_HASH"] = hashlib.sha256(
        (ROOT / "deploy/hosted/Caddyfile").read_bytes()
    ).hexdigest()
    run = partial(subprocess.run, cwd=ROOT, env=environment, check=True)

    if local:
        path = private_directory(state / "dev-hosted") / "env"
        if action == "dev-hosted":
            engine = run(
                ["docker", "version", "--format", "{{.Server.Version}}"],
                stdout=subprocess.PIPE, text=True,
            )
            major = re.match(r"v?(\d+)", engine.stdout)
            if not major or int(major[1]) < 28:
                raise OperationError("dev-hosted needs Docker Engine 28 or newer for loopback-only publishing.")
            if not path.exists():
                local_env(path, run)
    else:
        path = Path(os.getenv("PROD_ENV_FILE", "/private/hosted.env"))

    with TemporaryDirectory(prefix=".compose-", dir=state) as directory:
        env_file = Path(directory) / "env"
        env_file.write_text(read_env(path), encoding="utf-8")
        command = [
            "docker", "compose", "--project-name", project, "--env-file", str(env_file),
            "-f", "compose.hosted.yml",
        ]
        if local:
            command.extend(["-f", "compose.hosted.dev.yml"])

        def compose(*args, **kwargs):
            return run([*command, *args], **kwargs)

        try:
            rendered = compose("config", "--format", "json", capture_output=True, text=True)
            config = json.loads(rendered.stdout)
            image = validate_config(config, project, local)
            if action in ("dev-hosted", "prod", "prod-update"):
                validate_library(config)
        except (subprocess.CalledProcessError, json.JSONDecodeError, KeyError, StopIteration):
            raise OperationError(
                "Hosted Compose configuration is invalid. Check Docker Compose and the required entries "
                "in deploy/hosted/env.example."
            ) from None

        if action.endswith("-down"):
            compose("down")
            return
        if action.endswith("-logs"):
            compose("logs", "--follow", "--tail", "100")
            return
        if action in ("prod-backup", "prod-update"):
            directory = Path(os.getenv("PROD_BACKUP_DIR", str(state / "hosted-backups")))
            backup(compose, private_directory(directory))
        if action == "prod-backup":
            return
        if local:
            local_port_available(compose)
        run(["docker", "build", f"--tag={image}", "."])
        compose("pull", "--policy", "missing", "postgres", "caddy")
        compose("up", "--detach", "--wait", "--wait-timeout", "720", "--no-build", "--pull", "never")
        if local:
            print(f"Hosted development is ready at https://{DEV_HOST}")


def main():
    action, = sys.argv[1:]
    os.umask(0o077)
    state = private_directory(STATE)
    if action.endswith("-logs"):
        operate(action, state)
        return
    project = DEV_PROJECT if action.startswith("dev-hosted") else PROD_PROJECT
    with (state / f"{project}.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        operate(action, state)


if __name__ == "__main__":
    try:
        main()
    except OperationError as error:
        sys.exit(f"Hosted operation failed. {error}")
    except (OSError, RuntimeError, UnicodeError, subprocess.CalledProcessError):
        sys.exit("Hosted operation failed. Check Docker access, the hosted paths and the command output above.")
    except KeyboardInterrupt:
        sys.exit(130)
