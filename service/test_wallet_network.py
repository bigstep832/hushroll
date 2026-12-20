import unittest
from unittest.mock import MagicMock, patch

import grpc

from service import wallet_network as network


class WalletNetworkTests(unittest.TestCase):
    @patch.object(network.grpc, "secure_channel")
    def test_read_only_testnet_metadata(self, secure):
        rpc = secure.return_value.__enter__.return_value.unary_unary
        rpc.return_value.return_value = network.LightdInfo(chain="test", height=123, branch="abc")
        response = network.probe(network.SERVERS[0])
        self.assertEqual(response["height"], 123)
        self.assertEqual(response["status"], "testnet")
        self.assertEqual(rpc.call_args.args, (network.METHOD,))
        rpc.return_value.assert_called_once_with(b"", timeout=5)
        rpc.return_value.return_value = network.LightdInfo(chain="main", height=123)
        self.assertEqual(network.probe(network.SERVERS[0])["status"], "unexpected_response")
        rpc.return_value.side_effect = grpc.RpcError()
        self.assertEqual(network.probe(network.SERVERS[0])["status"], "unreachable")

    def test_cache_limits_repeated_reads(self):
        probe = MagicMock(return_value={"status": "unreachable"})
        with patch.object(network, "_cached", None), patch.object(network, "_until", 0), patch.object(network, "probe", probe):
            first = network.network_status()
            self.assertEqual(first, network.network_status())
            self.assertEqual(probe.call_count, 2)
