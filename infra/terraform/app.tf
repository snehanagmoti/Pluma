# Render: the web service (API, web client, realtime and background jobs in
# one container) and a free Key Value (Redis) instance for caches, rate
# limits and the Socket.IO adapter.
resource "random_password" "jwt" {
  length  = 64
  special = false
}

resource "random_password" "ai_keys" {
  length  = 64
  special = false
}

resource "random_password" "metrics" {
  length  = 48
  special = false
}

resource "random_password" "jobs" {
  length  = 48
  special = false
}

resource "render_keyvalue" "cache" {
  name   = "${var.name}-cache"
  plan   = "free"
  region = var.render_region
  # Cache-only: evict old keys instead of failing writes when full. Jobs
  # don't use it (JOBS_DURABLE=false), because the free instance is
  # in-memory and may restart.
  max_memory_policy = "allkeys_lru"
}

resource "render_web_service" "web" {
  name              = var.name
  plan              = var.render_plan
  region            = var.render_region
  health_check_path = "/health/ready"

  runtime_source = {
    image = {
      image_url = split(":", var.image)[0]
      tag       = length(split(":", var.image)) > 1 ? split(":", var.image)[1] : "latest"
    }
  }

  env_vars = {
    NODE_ENV                  = { value = "production" }
    TRUST_PROXY               = { value = "1" }
    MONGO_URI                 = { value = local.mongo_uri }
    MONGO_AUTO_INDEX          = { value = "false" }
    JWT_SECRET                = { value = random_password.jwt.result }
    AI_KEYS_ENCRYPTION_SECRET = { value = random_password.ai_keys.result }
    METRICS_TOKEN             = { value = random_password.metrics.result }
    REDIS_URL                 = { value = render_keyvalue.cache.connection_info.internal_connection_string }
    JOBS_DURABLE              = { value = "false" }
    JOB_WORKER_INLINE         = { value = "true" }
    # Recurring jobs (chapter releases, model training) run on in-process
    # timers: the uptime check hits the instance every 2 minutes, which keeps
    # the free plan awake. The GitHub Actions schedule can run hours late, so it
    # is only the backup. Overlapping runs are safe: each release and
    # announcement is claimed atomically, and training is idempotent.
    JOBS_RECURRING     = { value = "true" }
    JOBS_TRIGGER_TOKEN = { value = random_password.jobs.result }
    GOOGLE_CLIENT_ID   = { value = var.google_client_id }
    # 0.1 CPU on the free plan: shed load earlier than on a laptop.
    SHED_MAX_IN_FLIGHT = { value = "60" }
    SHED_MAX_LAG_MS    = { value = "250" }
  }

  lifecycle {
    # CI deploys each new image tag through Render's API; Terraform owns the
    # service's shape, not which build is running.
    ignore_changes = [runtime_source]
  }
}
