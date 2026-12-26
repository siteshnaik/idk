# Working rules

## Before coding
- Read package.json and the existing code first. Keep the stack, style and package manager already in use.
- For a new project with no stack specified: Next.js, TypeScript, Tailwind CSS.
- Look up current library docs with Context7 instead of relying on memory.

## While building
- Work unattended: make sensible choices and record them in PROGRESS.md instead of stopping to ask.
- Use the frontend-design skill for UI. Support phone, tablet and desktop, keyboard use and reduced motion.
- Never commit secrets. If a key is missing, add its name to .env.example, build around it and note it in PROGRESS.md.
- Never fake results: label placeholder data clearly.

## Git
- Work on a branch, never directly on the default branch. Do not force-push or deploy.
- Commit and push after each working step; cloud machines are temporary.

## Before finishing
- Run the ship-check skill. Fix what it finds, then push.
- Update PROGRESS.md: what is done, what is not, what needs the owner.
