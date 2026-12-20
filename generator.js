"use strict";

// Starter-style log generator: initial history plus a live stream.
(function () {
  const services = ["auth", "api", "db", "cache", "payment", "worker", "gateway", "search"];

  const templates = {
    INFO: [
      "User login successful for user {user}",
      "Request completed in {ms}ms with status 200",
      "Cache warmup finished for shard {shard}",
      "Health check passed on instance {shard}",
      "Deploy version {version} rolled out cleanly",
      "Scheduled job heartbeat received from worker {shard}"
    ],
    WARN: [
      "Slow query detected taking {ms}ms on orders table",
      "Cache miss rate rising on shard {shard}",
      "Retry attempt {retry} for upstream service {service}",
      "Connection pool usage above 80 percent",
      "Response latency p95 crossed {ms}ms threshold"
    ],
    ERROR: [
      "Payment failed for order {order} with code {code}",
      "Database connection reset after {ms}ms timeout",
      "Upstream timeout while calling {service} service",
      "Unhandled exception in request handler code {code}",
      "Failed to write audit log for user {user}"
    ],
    DEBUG: [
      "Cache lookup key session:{user} resolved in {ms}ms",
      "Query plan selected index idx_orders_{shard}",
      "Payload size {ms} bytes after compression",
      "Feature flag checkout_v2 evaluated for user {user}",
      "Rejected unsafe input <img src=x onerror=alert(1)> from client"
    ]
  };

  function pick(list) {
    return list[Math.floor(Math.random() * list.length)];
  }

  function pickLevel() {
    const roll = Math.random();
    if (roll < 0.55) return "INFO";
    if (roll < 0.75) return "DEBUG";
    if (roll < 0.92) return "WARN";
    return "ERROR";
  }

  function fill(template, service) {
    return template
      .replace("{service}", service)
      .replace("{ms}", String(20 + Math.floor(Math.random() * 2400)))
      .replace("{user}", String(1000 + Math.floor(Math.random() * 9000)))
      .replace("{shard}", String(Math.floor(Math.random() * 16)))
      .replace("{retry}", String(1 + Math.floor(Math.random() * 4)))
      .replace("{order}", String(50000 + Math.floor(Math.random() * 49999)))
      .replace("{code}", String(500 + Math.floor(Math.random() * 4)))
      .replace("{version}", "2." + Math.floor(Math.random() * 20) + ".0");
  }

  function createLog(id, timestamp) {
    const level = pickLevel();
    const service = pick(services);
    const message = fill(pick(templates[level]), service);
    return {
      id: id,
      timestamp: timestamp,
      level: level,
      service: service,
      message: message,
      searchText: (level + " " + service + " " + message).toLowerCase()
    };
  }

  function createInitialLogs(count) {
    const logs = new Array(count);
    const now = Date.now();
    for (let i = 0; i < count; i++) {
      logs[i] = createLog(i + 1, now - (count - i) * 120);
    }
    return logs;
  }

  function startStream(onLog, logsPerSecond, startId) {
    let nextId = startId;
    const timer = setInterval(function () {
      onLog(createLog(nextId, Date.now()));
      nextId++;
    }, Math.round(1000 / logsPerSecond));
    return function stopStream() {
      clearInterval(timer);
    };
  }

  window.LogGenerator = {
    createLog: createLog,
    createInitialLogs: createInitialLogs,
    startStream: startStream
  };
})();