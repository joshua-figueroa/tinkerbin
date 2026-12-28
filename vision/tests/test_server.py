from collections.abc import Iterator

import grpc
import pytest
from grpc_health.v1 import health_pb2, health_pb2_grpc
from tinkerbin.vision.v1 import vision_pb2, vision_pb2_grpc

from tinkerbin_vision.server import create_server


@pytest.fixture
def vision_channel() -> Iterator[grpc.Channel]:
    server = create_server(0)
    port = server.add_insecure_port("127.0.0.1:0")
    server.start()
    channel = grpc.insecure_channel(f"127.0.0.1:{port}")
    try:
        grpc.channel_ready_future(channel).result(timeout=5)
        yield channel
    finally:
        channel.close()
        server.stop(grace=0).wait()


def test_get_status_reports_ready(vision_channel: grpc.Channel) -> None:
    response = vision_pb2_grpc.VisionServiceStub(vision_channel).GetStatus(
        vision_pb2.GetStatusRequest()
    )

    assert response.ready is True
    assert response.version == "0.1.0"


def test_identify_image_returns_stub_detection(vision_channel: grpc.Channel) -> None:
    response = vision_pb2_grpc.VisionServiceStub(vision_channel).IdentifyImage(
        vision_pb2.IdentifyImageRequest(
            image=b"\x89PNG\r\n\x1a\n", mime_type="image/png"
        )
    )

    assert len(response.detections) == 1
    assert response.detections[0].label == "stub-component"
    assert response.detections[0].confidence == 1.0
    assert response.detections[0].box.x == 0.0
    assert response.detections[0].box.y == 0.0
    assert response.detections[0].box.width == 1.0
    assert response.detections[0].box.height == 1.0


def test_identify_image_rejects_empty_image(vision_channel: grpc.Channel) -> None:
    stub = vision_pb2_grpc.VisionServiceStub(vision_channel)

    with pytest.raises(grpc.RpcError) as error:
        stub.IdentifyImage(
            vision_pb2.IdentifyImageRequest(image=b"", mime_type="image/png")
        )

    assert error.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_identify_image_rejects_unsupported_mime_type(
    vision_channel: grpc.Channel,
) -> None:
    stub = vision_pb2_grpc.VisionServiceStub(vision_channel)

    with pytest.raises(grpc.RpcError) as error:
        stub.IdentifyImage(
            vision_pb2.IdentifyImageRequest(image=b"image", mime_type="image/gif")
        )

    assert error.value.code() == grpc.StatusCode.INVALID_ARGUMENT


def test_standard_grpc_health_reports_serving_without_camera(
    vision_channel: grpc.Channel,
) -> None:
    response = health_pb2_grpc.HealthStub(vision_channel).Check(
        health_pb2.HealthCheckRequest(service="")
    )

    assert response.status == health_pb2.HealthCheckResponse.SERVING
