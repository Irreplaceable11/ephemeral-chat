"""Local-only UDP path for Playwright MCP. Run under WSL2 mirrored networking.
All veth links, forwarding and NAT rules live in disposable network namespaces.
Only loopback sockets are opened in the original namespace, two per lane.
"""
import contextlib
import os
import selectors
import signal
import socket
import subprocess
import sys
import time


def udp(address, port):
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((address, port))
    return sock


def run(*args, pid=None):
    prefix = ["nsenter", "-t", str(pid), "-n"] if pid else []
    subprocess.run(prefix + list(args), check=True)


def lab(stack):
    blocked = "--block" in sys.argv
    wan_test = "--wan" in sys.argv
    slow = "--slow" in sys.argv
    delay = 45 if wan_test or slow or "--clean-wan" in sys.argv else 20
    lanes = 2 if "--dual" in sys.argv else 1
    local = [udp("127.0.0.1", 41876+i) for i in range(2*lanes)]
    os.unshare(os.CLONE_NEWNET)
    # The parent namespace is the WAN. Two routers translate separate LANs.
    def isolated():
        child = subprocess.Popen(["unshare", "-n", "sleep", "660"])
        stack.callback(child.wait)
        stack.callback(child.terminate)
        for _ in range(100):
            if not os.path.samefile("/proc/self/ns/net", f"/proc/{child.pid}/ns/net"):
                return child.pid
            time.sleep(.01)
        raise RuntimeError("netns unavailable")

    def interface(pid, name, address):
        run("ip", "addr", "add", address, "dev", name, pid=pid)
        run("ip", "link", "set", name, "up", pid=pid)

    hosts = []
    for i in range(2):
        host, router = isolated(), isolated()
        hosts.append(host)
        net = f"10.17.{i}."
        run("ip", "link", "add", "lan", "type", "veth", "peer", "name", "client")
        run("ip", "link", "set", "lan", "netns", str(router))
        run("ip", "link", "set", "client", "netns", str(host))
        interface(host, "client", net+"2/24")
        interface(router, "lan", net+"1/24")
        run("ip", "route", "add", "default", "via", net+"1", pid=host)
        if i == 0:
            run("ip", "link", "add", "wan0", "type", "veth", "peer", "name", "wan1")
        wan = "wan"+str(i)
        run("ip", "link", "set", wan, "netns", str(router))
        public = "192.0.2."+str(i+1)
        interface(router, wan, public+"/24")
        run("sysctl", "-q", "-w", "net.ipv4.ip_forward=1", pid=router)
        run("iptables", "-t", "nat", "-A", "POSTROUTING", "-o", wan,
            "-j", "SNAT", "--to-source", public, pid=router)
        # No static inbound mapping. The return path only appears once
        # both peers have sent connectivity checks through their own NAT.
        run("iptables", "-A", "INPUT", "-i", wan, "-p", "udp",
            "-j", "DROP", pid=router)
        run("iptables", "-A", "FORWARD", "-i", wan, "-m", "conntrack",
            "!", "--ctstate", "ESTABLISHED", "-j", "DROP", pid=router)
        run("tc", "qdisc", "add", "dev", wan, "root", "netem", "delay", f"{delay}ms",
            "loss", "100%" if blocked else "0%",
            *(["rate", "400kbit"] if slow and i == 0 else []), pid=router)

    links = []
    for index, host in enumerate(hosts * lanes):
        i, port = index % 2, 45678 + index // 2
        fd = os.open(f"/proc/{host}/ns/net",os.O_RDONLY)
        try:
            os.setns(fd, os.CLONE_NEWNET)
        finally:
            os.close(fd)
        link = udp(f"10.17.{i}.2", port)
        link.connect((f"192.0.2.{2-i}", port))
        links.append(link)

    peers = [None] * len(links)
    counts = [0] * len(links)
    packets = [0, 0]
    selector = selectors.DefaultSelector()
    for i in range(len(links)):
        selector.register(local[i], selectors.EVENT_READ, (i, True))
        selector.register(links[i], selectors.EVENT_READ, (i, False))
    print("lab ready", "blocked" if blocked else f"{2*delay} ms RTT", flush=True)
    repeat = "--repeat" in sys.argv or lanes > 1
    end = time.monotonic()+(600 if repeat else 150)
    last = time.monotonic()
    idle = end
    while time.monotonic()<end:
        for key, _ in selector.select(.5):
            i, outbound = key.data
            data, origin = key.fileobj.recvfrom(4096)
            if repeat:
                idle = time.monotonic()+12
            if outbound:
                if peers[i] is None and data[4:8] == bytes.fromhex("2112a442"):
                    peers[i] = origin
                    if blocked:
                        end=min(end,time.monotonic()+18)
                if peers[i] == origin:
                    if wan_test and len(data)>900:
                        # Both connections share the loss schedule and qdisc.
                        packets[i%2]+=1
                        if packets[i%2]%150==0:
                            continue
                    links[i].send(data)
            elif peers[i]:
                counts[i] += len(data)
                local[i].sendto(data, peers[i])
        if time.monotonic()-last>5 and sum(counts):
            print("routed UDP bytes", counts, flush=True)
            last=time.monotonic()
        if repeat:
            if sum(counts) and time.monotonic()>idle:
                break
            continue
        if sum(counts)>1048576 and "--clean-wan" not in sys.argv:
            end=min(end,time.monotonic()+8)
        if "--clean-wan" in sys.argv and max(counts)>8388608:
            end=min(end,time.monotonic()+4)
    print("total UDP bytes",counts,flush=True)
    if not all(peers) or (blocked and any(counts)) or (not blocked and max(counts)<1048576):
        raise RuntimeError("expected network path not observed")
    if lanes > 1 and counts[3] < 524288:
        raise RuntimeError("second data path not observed")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with contextlib.ExitStack() as stack:
        lab(stack)
