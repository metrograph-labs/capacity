# @capacity/documents

This package has the document service: the reference service of the lab, with a store of documents in memory. The service is there two times, over one store. The first is a bare handler on `node:http`. The second is a procedures host with the faces HTTP, WebSocket and MCP. Thus the difference between the two is the cost of the host.

The package is private: it is a tool of this repository. It is a small copy of the shape of the reference service of [systems](https://github.com/metrograph-labs/systems), which is not on npm.

## The entries

| Entry | What it has |
| --- | --- |
| `@capacity/documents` | The calls as data: the wires, `callOf` and `seedsOf`. It imports no server. |
| `@capacity/documents/store` | `memoryStore`: the documents of each tenant in memory. Each call can do more work, thus a gate can have a slower subject. |
| `@capacity/documents/bare` | `bareDocuments`: the bare handler, with `POST /doc/<operation>`. |
| `@capacity/documents/host` | `documentHost`: the procedures `doc.put`, `doc.get` and `doc.list` on `@procedures/peer`, as a service of `@mark1russell7/service`. |
| `@capacity/documents/driver` | `main` and `drive`: the driver of the lab for the four wires. |
| `@capacity/documents/open-loop` | `openLoop` and `runDriver`: the open loop of each driver on Node, for calls of any type. The driver of the protocols of the lab also uses it. |

## The wires

| Wire | One call |
| --- | --- |
| `bare` | `POST /doc/get` to the bare handler, with the input as JSON. |
| `http` | `POST /api/doc/get` to the host. |
| `websocket` | One `request` frame on an open WebSocket. |
| `mcp` | One `tools/call` of the tool `doc.get`, in an open session of `/mcp`. |

Each wire sends the bearer token of the tenant, and each server examines it and the input. A call with a wrong input is a failure on each wire.

## The driver

The driver reads the plan of the client `load` of `@mark1russell7/harness`, and it writes the lines of that client. Thus the harness reads its runs in the same way. The client `load` sends whole HTTP texts, thus it cannot open a session of MCP or a WebSocket.

- **One driver for each wire.** The four wires have one loop, one pool and one clock. Thus the difference of two latencies is not a difference of two drivers.
- **The arrivals.** The driver sends each arrival at its planned time. An arrival with no idle connection waits for one, and the line `sent` gives that wait.
- **Before the run.** The driver opens each connection, writes the documents that the plan reads, and makes 8 small calls on each connection. Then it writes `ready`.
- **The latency.** The driver runs on Node, thus its own work is in each latency. Compare the latencies of two wires, and do not read one of them as the latency of a server alone.
