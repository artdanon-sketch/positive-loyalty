#!/usr/bin/env bash
# Версия оболочки из LiveUpdatePlugin.java — единственного места, где она записана.
set -euo pipefail

SOURCE="$(dirname "$0")/../shared/android/java/app/positive/loyalty/shell/LiveUpdatePlugin.java"
VERSION=$(sed -nE 's/.*static final int SHELL = ([0-9]+);.*/\1/p' "$SOURCE")
[[ "$VERSION" =~ ^[0-9]+$ ]] || { echo "Нет «static final int SHELL = N;» в $SOURCE" >&2; exit 1; }
echo "$VERSION"
