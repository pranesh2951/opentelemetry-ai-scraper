export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initNodeTelemetry } = await import("./instrumentation.node");
    initNodeTelemetry();
  }
}

export async function onRequestError(
  err: { digest?: string } & Error,
  request: {
    path: string;
    method: string;
    headers: Record<string, string | string[] | undefined>;
  },
  context: {
    routerKind: string;
    routePath: string;
    routeType: string;
    renderSource?: string;
  }
) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { emitTelemetryEvent } = await import("./telemetry-logger");
    emitTelemetryEvent({
      severity: "ERROR",
      eventType: "nextjs.request_error",
      message: err.message || "Unhandled Next.js server error",
      error: err,
      attributes: {
        "http.request.method": request.method,
        "url.path": request.path,
        "nextjs.route": context.routePath,
        "nextjs.route_type": context.routeType,
        "nextjs.router_kind": context.routerKind,
        "error.digest": err.digest ?? "",
      },
    });
  }
}
