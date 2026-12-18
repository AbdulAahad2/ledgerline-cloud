#!/usr/bin/env bash
# Forgotten a password? Gives one user a temporary password. Only works on the computer where Ledgerline runs.
cd "$(dirname "$0")" || exit 1
exec node --disable-warning=ExperimentalWarning tools/reset-password.js
