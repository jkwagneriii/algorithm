# algoart-scaffold-tmp

## Develop

```bash
npm install
npm run dev
```

`npm run build` runs `tsc --noEmit` + a production build to `dist/`.

## Deploy

Vercel: import the repo, Vite is auto-detected. `vercel.json` handles the SPA
rewrite and security headers.
