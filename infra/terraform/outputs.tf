output "url" {
  description = "Public address of the app."
  value       = render_web_service.web.url
}

output "render_service_id" {
  description = "Set as the RENDER_SERVICE_ID repository variable for the deploy workflow."
  value       = render_web_service.web.id
}

output "mongo_uri" {
  description = "Set as the MONGO_URI repository secret (migrations run from CI)."
  value       = local.mongo_uri
  sensitive   = true
}

output "jobs_trigger_token" {
  description = "Set as the JOBS_TRIGGER_TOKEN repository secret (the scheduler workflow uses it)."
  value       = random_password.jobs.result
  sensitive   = true
}

output "metrics_token" {
  description = "Bearer token Grafana Cloud uses to scrape /metrics."
  value       = random_password.metrics.result
  sensitive   = true
}
