provider "render" {
  owner_id = var.render_owner_id
  # api_key from RENDER_API_KEY
  wait_for_deploy_completion = false
}

# Credentials from MONGODB_ATLAS_CLIENT_ID / MONGODB_ATLAS_CLIENT_SECRET
# (an Atlas service account with Organization Project Creator).
provider "mongodbatlas" {}

provider "grafana" {
  url                          = var.grafana_url
  auth                         = var.grafana_auth
  stack_id                     = var.grafana_stack_id
  connections_api_url          = var.grafana_connections_url
  connections_api_access_token = var.grafana_connections_token
  sm_url                       = var.grafana_sm_url
  sm_access_token              = var.grafana_sm_token
}
