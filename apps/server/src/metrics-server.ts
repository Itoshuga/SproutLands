// Prometheus metrics of the process (rooms, players, wake and checkpoint durations), on the loopback
// interface only: a monitoring agent on the same machine scrapes them; players never reach them.
import { createServer, type Server } from 'node:http';
import type { MetricsRegistry } from '@cozy/telemetry';

export function startMetricsServer(port: number, registry: MetricsRegistry): Promise<Server> {
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/metrics') {
      response
        .writeHead(200, { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' })
        .end(registry.toPrometheus());
    } else {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}
