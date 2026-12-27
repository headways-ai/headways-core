terraform {
  required_version = ">= 1.5.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.16.0"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 5.32"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

provider "google-beta" {
  project = var.project_id
  region  = var.region
}

module "network" {
  source     = "../modules/network"
  project_id = var.project_id
  region     = var.region

  name                          = var.network_name
  subnet_name                   = "${var.network_name}-subnet"
  subnet_cidr_range             = var.subnet_cidr_range
  pods_secondary_range          = { name = "${var.network_name}-pods", cidr = var.pods_cidr_range }
  services_secondary_range      = { name = "${var.network_name}-services", cidr = var.services_cidr_range }
  enable_private_service_access = true
  enable_cloud_nat              = true
  nat_ip_name                   = "${var.network_name}-nat"
}

resource "google_service_account" "gke_nodes" {
  project      = var.project_id
  account_id   = "${var.cluster_name}-nodes"
  display_name = "GKE nodes for ${var.cluster_name}"
}

module "gke" {
  source     = "../modules/gke"
  project_id = var.project_id
  location   = var.region

  cluster_name                  = var.cluster_name
  network                       = module.network.network_self_link
  subnetwork                    = module.network.subnetwork_self_link
  pods_secondary_range_name     = module.network.pods_secondary_range_name
  services_secondary_range_name = module.network.services_secondary_range_name
  default_node_service_account  = google_service_account.gke_nodes.email
  workload_pool                 = "${var.project_id}.svc.id.goog"
  enable_private_nodes          = true
  enable_private_endpoint       = false
  node_pools = {
    general = {
      machine_type         = var.node_machine_type
      min_node_count       = var.node_min_count
      max_node_count       = var.node_max_count
      service_account      = google_service_account.gke_nodes.email
      enable_private_nodes = true
    }
  }
}

module "cloud_sql" {
  source     = "../modules/cloud-sql"
  project_id = var.project_id
  region     = var.region

  instance_name       = var.database_instance_name
  tier                = var.database_tier
  disk_size_gb        = var.database_disk_size_gb
  database_name       = var.database_name
  database_user       = var.database_user
  private_network     = module.network.network_self_link
  enable_public_ip    = false
  availability_type   = "ZONAL"
  deletion_protection = false
}

module "artifact_registry" {
  source        = "../modules/artifact-registry"
  project_id    = var.project_id
  location      = var.region
  repository_id = var.repository_id
}

module "storage" {
  source     = "../modules/storage"
  project_id = var.project_id
  buckets = {
    (var.workspace_bucket_name) = { location = var.region }
    (var.backup_bucket_name)    = { location = var.region, versioning = true }
  }
}
