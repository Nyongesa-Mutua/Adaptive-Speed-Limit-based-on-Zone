# Road Telemetry Backend (VM Runbook)

## 1. First-Time Setup on Debian VM
```bash
# Swap (2GB) for e2-micro stability
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# Install Redis + Bun
sudo apt update && sudo apt install -y redis-server curl unzip
sudo sed -i 's/^appendonly no/appendonly yes/' /etc/redis/redis.conf
sudo systemctl enable --now redis-server
curl -fsSL [https://bun.sh/install](https://bun.sh/install) | bash
source ~/.bashrc
