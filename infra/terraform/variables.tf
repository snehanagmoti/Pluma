# Accounts. Provider credentials themselves come from environment variables
# (see README): RENDER_API_KEY, MONGODB_ATLAS_CLIENT_ID/_SECRET, and the
# Grafana tokens below, so nothing secret is written in .tf files.
variable "render_owner_id" {
  description = "Render workspace id (Account settings, starts with tea- or usr-)."
  type        = string
}

variable "atlas_org_id" {
  description = "MongoDB Atlas organisation id."
  type        = string
}

variable "grafana_url" {
  description = "Grafana Cloud stack URL, e.g. https://pluma.grafana.net"
  type        = string
}

variable "grafana_auth" {
  description = "Grafana service account token (stack admin)."
  type        = string
  sensitive   = true
}

variable "grafana_stack_id" {
  description = "Grafana Cloud stack id (number shown in the Cloud portal)."
  type        = string
}

variable "grafana_connections_token" {
  description = "Cloud access policy token with integration-management scope, for the metrics scrape job."
  type        = string
  sensitive   = true
}

variable "grafana_connections_url" {
  description = "Connections API URL for the stack's region (Cloud portal > stack > details)."
  type        = string
}

variable "grafana_sm_token" {
  description = "Synthetic Monitoring access token."
  type        = string
  sensitive   = true
}

variable "grafana_sm_url" {
  description = "Synthetic Monitoring API URL for the stack's region."
  type        = string
}

variable "alert_email" {
  description = "Where alerts are sent."
  type        = string
}

# Deployment shape. Defaults are the free tiers.
variable "name" {
  type    = string
  default = "pluma"
}

variable "render_region" {
  description = "Render region; Singapore is closest to India."
  type        = string
  default     = "singapore"
}

variable "render_plan" {
  description = "free sleeps after 15 idle minutes (the uptime check keeps it awake); starter is always on."
  type        = string
  default     = "free"
}

variable "atlas_region" {
  description = "Atlas region for the free M0 cluster, next to the Render region."
  type        = string
  default     = "AP_SOUTHEAST_1"
}

variable "image" {
  description = "Container image the web service starts from. CI deploys newer tags; Terraform only sets the first one."
  type        = string
  default     = "ghcr.io/snehanagmoti/pluma:latest"
}

variable "google_client_id" {
  description = "Optional Google sign-in client id."
  type        = string
  default     = ""
}
