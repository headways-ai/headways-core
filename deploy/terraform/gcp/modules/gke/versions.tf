terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 5.32, < 7.0"
    }
    google-beta = {
      source  = "hashicorp/google-beta"
      version = "~> 5.32"
    }
  }
}
