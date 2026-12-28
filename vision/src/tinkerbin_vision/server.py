from concurrent.futures import ThreadPoolExecutor

import grpc
from grpc_health.v1 import health, health_pb2, health_pb2_grpc
from tinkerbin.vision.v1 import vision_pb2, vision_pb2_grpc

VERSION = "0.1.0"
ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_RECEIVE_MESSAGE_LENGTH = 10 * 1024 * 1024


class VisionService(vision_pb2_grpc.VisionServiceServicer):
    def GetStatus(
        self,
        request: vision_pb2.GetStatusRequest,
        context: grpc.ServicerContext,
    ) -> vision_pb2.GetStatusResponse:
        del request, context
        return vision_pb2.GetStatusResponse(ready=True, version=VERSION)

    def IdentifyImage(
        self,
        request: vision_pb2.IdentifyImageRequest,
        context: grpc.ServicerContext,
    ) -> vision_pb2.IdentifyImageResponse:
        if not request.image:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "image is required")
        if request.mime_type not in ALLOWED_MIME_TYPES:
            context.abort(
                grpc.StatusCode.INVALID_ARGUMENT, "unsupported image MIME type"
            )
        return vision_pb2.IdentifyImageResponse(
            detections=[
                vision_pb2.Detection(
                    label="stub-component",
                    confidence=1.0,
                    box=vision_pb2.BoundingBox(x=0.0, y=0.0, width=1.0, height=1.0),
                )
            ]
        )


def create_server(port: int) -> grpc.Server:
    server = grpc.server(
        ThreadPoolExecutor(max_workers=4),
        options=(("grpc.max_receive_message_length", MAX_RECEIVE_MESSAGE_LENGTH),),
    )
    vision_pb2_grpc.add_VisionServiceServicer_to_server(VisionService(), server)
    health_servicer = health.HealthServicer()
    health_servicer.set("", health_pb2.HealthCheckResponse.SERVING)
    health_servicer.set(
        "tinkerbin.vision.v1.VisionService", health_pb2.HealthCheckResponse.SERVING
    )
    health_pb2_grpc.add_HealthServicer_to_server(health_servicer, server)
    if port != 0 and server.add_insecure_port(f"[::]:{port}") == 0:
        raise RuntimeError(f"could not bind vision service to port {port}")
    return server
