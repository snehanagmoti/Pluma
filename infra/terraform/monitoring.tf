# Grafana Cloud (free tier): scrape the app's Prometheus metrics, probe it
# from several regions, chart it, and alert by email.

# Pull /metrics every 60 s. This also counts as traffic, so together with
# the uptime check it keeps the free Render instance from sleeping.
resource "grafana_connections_metrics_endpoint_scrape_job" "app" {
  stack_id                    = var.grafana_stack_id
  name                        = "${var.name}-app"
  enabled                     = true
  authentication_method       = "bearer"
  authentication_bearer_token = random_password.metrics.result
  url                         = "${render_web_service.web.url}/metrics"
  scrape_interval_seconds     = 60
}

data "grafana_synthetic_monitoring_probes" "all" {}

# Uptime check against the readiness endpoint (database reachable) from
# three public probe locations.
resource "grafana_synthetic_monitoring_check" "ready" {
  job       = "${var.name}-ready"
  target    = "${render_web_service.web.url}/health/ready"
  enabled   = true
  frequency = 120000
  timeout   = 10000
  probes = [
    for name in ["Singapore", "Mumbai", "Frankfurt"] :
    data.grafana_synthetic_monitoring_probes.all.probes[name]
    if contains(keys(data.grafana_synthetic_monitoring_probes.all.probes), name)
  ]
  labels = { service = var.name }

  settings {
    http {
      method                          = "GET"
      valid_status_codes              = [200]
      fail_if_not_ssl                 = true
      fail_if_body_not_matches_regexp = ["\"status\":\"ready\""]
    }
  }
}

# Grafana Cloud no longer accepts `alert_sensitivity` on new checks, so the
# alert is attached separately. The three probes run 15 checks in 10 minutes;
# 5 failures means the site is down or failing for a sustained period.
resource "grafana_synthetic_monitoring_check_alerts" "ready" {
  check_id = grafana_synthetic_monitoring_check.ready.id
  alerts = [{
    name        = "ProbeFailedExecutionsTooHigh"
    threshold   = 5
    period      = "10m"
    runbook_url = ""
  }]
}

resource "grafana_folder" "pluma" {
  title = "Pluma"
}

data "grafana_data_source" "prometheus" {
  name = "grafanacloud-${split(".", trimprefix(var.grafana_url, "https://"))[0]}-prom"
}

resource "grafana_dashboard" "overview" {
  folder      = grafana_folder.pluma.uid
  config_json = templatefile("${path.module}/dashboards/overview.json.tftpl", { datasource = data.grafana_data_source.prometheus.uid })
}

resource "grafana_apps_notifications_receiver_v1beta1" "email" {
  metadata {
    uid = "${var.name}-email"
  }
  spec {
    title = "${var.name}-email"
    email_v1 {
      uid       = "${var.name}-email-1"
      addresses = [var.alert_email]
    }
  }
}

resource "grafana_notification_policy" "root" {
  contact_point = grafana_apps_notifications_receiver_v1beta1.email.spec.title
  group_by      = ["alertname"]
}

locals {
  # One Prometheus query per alert; the rule fires when the value is above
  # the threshold for the `for` duration.
  alerts = {
    "High error rate" = {
      expr      = "sum(rate(pluma_http_request_duration_seconds_count{status=~\"5..\",status!=\"503\"}[5m])) / clamp_min(sum(rate(pluma_http_request_duration_seconds_count[5m])), 1e-9)"
      threshold = 0.05
      for       = "5m"
      summary   = "More than 5% of requests are failing with a server error."
    }
    "Shedding load" = {
      expr      = "sum(rate(pluma_requests_shed_total[5m])) / clamp_min(sum(rate(pluma_http_request_duration_seconds_count[5m])), 1e-9)"
      threshold = 0.02
      for       = "10m"
      summary   = "The server is turning away more than 2% of requests because it is saturated. Time to scale up."
    }
    "Slow responses" = {
      expr      = "histogram_quantile(0.95, sum by (le) (rate(pluma_http_request_duration_seconds_bucket[5m])))"
      threshold = 1.5
      for       = "10m"
      summary   = "95th percentile response time is above 1.5 seconds."
    }
  }
}

resource "grafana_rule_group" "app" {
  name             = "${var.name}-app"
  folder_uid       = grafana_folder.pluma.uid
  interval_seconds = 60

  dynamic "rule" {
    for_each = local.alerts
    content {
      name           = rule.key
      condition      = "threshold"
      for            = rule.value.for
      no_data_state  = "OK"
      exec_err_state = "Error"
      annotations    = { summary = rule.value.summary }
      labels         = { service = var.name }

      data {
        ref_id         = "query"
        datasource_uid = data.grafana_data_source.prometheus.uid
        relative_time_range {
          from = 600
          to   = 0
        }
        model = jsonencode({ refId = "query", expr = rule.value.expr, instant = true })
      }

      data {
        ref_id         = "threshold"
        datasource_uid = "__expr__"
        relative_time_range {
          from = 0
          to   = 0
        }
        model = jsonencode({
          refId      = "threshold"
          type       = "threshold"
          expression = "query"
          conditions = [{ evaluator = { type = "gt", params = [rule.value.threshold] } }]
        })
      }
    }
  }
}
