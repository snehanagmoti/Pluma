# MongoDB Atlas: one project with a free M0 cluster (512 MB, shared CPU).
resource "mongodbatlas_project" "pluma" {
  name   = var.name
  org_id = var.atlas_org_id
}

resource "mongodbatlas_advanced_cluster" "pluma" {
  project_id   = mongodbatlas_project.pluma.id
  name         = var.name
  cluster_type = "REPLICASET"

  replication_specs = [{
    region_configs = [{
      provider_name         = "TENANT"
      backing_provider_name = "AWS"
      region_name           = var.atlas_region
      priority              = 7
      electable_specs = {
        instance_size = "M0"
      }
    }]
  }]

  termination_protection_enabled = true
}

resource "random_password" "db" {
  length  = 32
  special = false
}

# The app's own user: read/write on the pluma database only.
resource "mongodbatlas_database_user" "app" {
  project_id         = mongodbatlas_project.pluma.id
  username           = "${var.name}-app"
  password           = random_password.db.result
  auth_database_name = "admin"

  roles {
    role_name     = "readWrite"
    database_name = var.name
  }
}

# Render's free plan has no fixed outbound IPs, so Atlas must accept any
# address; access is still limited to TLS plus the app user's 32-character
# password. On paid Render plans, list Render's static outbound IPs instead.
resource "mongodbatlas_project_ip_access_list" "anywhere" {
  project_id = mongodbatlas_project.pluma.id
  cidr_block = "0.0.0.0/0"
  comment    = "Render free plan (no static egress IPs)"
}

locals {
  # mongodb+srv://pluma.xxxx.mongodb.net -> with credentials and database.
  srv_host  = trimprefix(mongodbatlas_advanced_cluster.pluma.connection_strings.standard_srv, "mongodb+srv://")
  mongo_uri = "mongodb+srv://${mongodbatlas_database_user.app.username}:${random_password.db.result}@${local.srv_host}/${var.name}?retryWrites=true&w=majority&appName=${var.name}"
}
