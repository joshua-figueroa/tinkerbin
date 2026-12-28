import os
import signal

from .server import create_server


def main() -> None:
    port = int(os.environ.get("TINKERBIN_VISION_PORT", "50051"))
    server = create_server(port)
    if port == 0:
        server.add_insecure_port("[::]:0")

    def stop_service(_signum: int, _frame: object) -> None:
        server.stop(grace=5).wait()

    signal.signal(signal.SIGINT, stop_service)
    signal.signal(signal.SIGTERM, stop_service)
    server.start()
    try:
        server.wait_for_termination()
    finally:
        server.stop(grace=5).wait()


if __name__ == "__main__":
    main()
