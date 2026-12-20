"""Read public lightwalletd metadata. No request parameters or wallet access."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from threading import Lock
from time import monotonic

import grpc
from google.protobuf import descriptor_pb2, descriptor_pool, message_factory
from google.protobuf.message import DecodeError

SERVERS = ("testnet.fastz.cash:443", "testnet.zec.rocks:443")
METHOD = "/cash.z.wallet.sdk.rpc.CompactTxStreamer/GetLightdInfo"

# Wire-compatible projection of lightwallet-protocol/walletrpc/service.proto.
schema = descriptor_pb2.FileDescriptorProto(name="wallet_health.proto", syntax="proto3")
info = schema.message_type.add(name="LightdInfo")
for name, number, kind in (("chain", 4, "STRING"), ("branch", 6, "STRING"), ("height", 7, "UINT64")):
    info.field.add(name=name, number=number, label=1,
                   type=getattr(descriptor_pb2.FieldDescriptorProto, "TYPE_" + kind))
LightdInfo = message_factory.GetMessageClass(
    descriptor_pool.DescriptorPool().Add(schema).message_types_by_name["LightdInfo"]
)


def probe(server):
    try:
        with grpc.secure_channel(server, grpc.ssl_channel_credentials()) as channel:
            call = channel.unary_unary(METHOD, response_deserializer=LightdInfo.FromString)
            result = call(b"", timeout=5)
        if result.chain != "test" or not result.height:
            return {"server": server, "status": "unexpected_response"}
        return {"server": server, "status": "testnet", "height": result.height,
                "branch": result.branch}
    except (grpc.RpcError, DecodeError):
        return {"server": server, "status": "unreachable"}


_lock = Lock()
_cached = None
_until = 0


def network_status():
    global _cached, _until
    with _lock:
        if _cached is None or monotonic() >= _until:
            with ThreadPoolExecutor(max_workers=len(SERVERS)) as pool:
                servers = list(pool.map(probe, SERVERS))
            _cached = {"servers": servers, "checked_at": datetime.now(timezone.utc).isoformat()}
            _until = monotonic() + 15
        return _cached
