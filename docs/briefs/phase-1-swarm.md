# How to run phase 1 as a swarm

Coordinator: read docs/PROJECT.md and docs/briefs/phase-1-photo.md, then run this split. All workers share this one folder (no Git worktrees); nobody edits a file they do not own.

1. First, yourself: write docs/api-contract.md with the exact request, response, streaming events and error codes, plus the root package.json and folder skeleton. Everyone builds against it.
2. `server` owns `server/`. Use the gemini-api-dev skill for SDK details, but keep the models the brief names and use `ai.models.generateContent`, which works with both an API key and Google Cloud identity.
3. `client` owns `client/`. Use the modern web guidance skill if it is available.
4. `platform` owns Dockerfile, .dockerignore, .gitignore, scripts/, README.md and docs/ARCHITECTURE.md. Use the cloud-run-basics skill to get the container right for Cloud Run. Read only: do not run gcloud or deploy.
5. `verifier` starts when server and client report done. It owns no product files. It runs npm test and npm run build, checks every numbered point in the brief against the code, and posts each gap to its owner until
   they are fixed.

Keep it to these four workers. Finish with a short report: what was built, test and build results, and anything uncertain.
