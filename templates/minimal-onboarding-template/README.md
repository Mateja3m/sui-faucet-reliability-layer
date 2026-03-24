# Minimal Adoption Signal Template

This folder demonstrates direct integration of the reliability suite into a template onboarding flow.

## Usage

```bash
cd templates/minimal-onboarding-template
SUI_ADDRESS=0xYOUR_ADDRESS SUI_NETWORK=devnet npm run onboarding:fund
```

## What it proves

- A template repo can invoke the suite as an onboarding bootstrap step.
- New developers can run one command to fund a dev wallet with retry/failover behavior.
