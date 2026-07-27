# Submission Allowlist

Keep the submission focused on source, reproducibility, evidence, and the static deployment.

## Include

- `README.md`
- `ARCHITECTURE.md`
- `SETUP_SIGNOZ.md`
- `REAL_SIGNOZ_PROOF.md`
- `STATUS_REPORT.md`
- `MISSION_STATUS.md`
- `LICENSE` if present
- `.gitignore`
- `.env.example`
- `casting.yaml`
- `casting.yaml.lock`
- `pours/`
- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `jest.config.js`
- `src/`
- `public/`
- `tests/`
- `docker-compose.yml`
- `otel-collector-config.yaml`
- `vercel.json`
- selected evidence assets

## Exclude

- `node_modules/`
- `dist/`
- `coverage/`
- `.nyc_output/`
- temporary downloads
- executables
- secrets
- obsolete video placeholders
- unrelated assets

## Notes

- `pours/` is generated Foundry reproducibility output and should be kept.
- Preserve `casting.yaml` and `casting.yaml.lock` exactly as generated.
- Keep the preserved interactive draft at `public/interactive-draft.html` for reference only.
