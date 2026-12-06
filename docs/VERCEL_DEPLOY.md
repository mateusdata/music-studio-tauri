# Deploy na Vercel — Passo a Passo

Guia simples de como este projeto (React + Vite + Rust/WebAssembly) foi configurado e publicado na Vercel, caso precise recriar do zero.

---

## 1. Pré-requisitos no repositório

Os arquivos abaixo já estão na raiz do projeto e fazem toda a compilação automática no servidor da Vercel (você **não** precisa compilar `dist/` nem `src/wasm-pkg/` localmente para subir — ambos ficam no `.gitignore`):

- **`vercel.json`**: diz para a Vercel usar Vite, rodar `npm run build:web`, publicar `dist/` e servir arquivos `.wasm` com header `Content-Type: application/wasm`.
- **`scripts/build-web.sh`**: script principal chamado por `npm run build:web`. Ele:
  1. Executa `scripts/build-wasm.sh` (compila o motor Rust para WebAssembly).
  2. Garante que as dependências Node (`tsc`, `vite`) estejam instaladas (`npm ci --include=dev` se `node_modules/.bin/tsc` não existir).
  3. Roda `npm run build` (`tsc && vite build`), gerando a pasta `dist/`.
  4. Gera `dist/build-manifest.json` com versões e hashes dos artefatos.
- **`scripts/build-wasm.sh`**: prepara o ambiente Rust dentro do container da Vercel automaticamente:
  1. Instala `rustup` / `cargo` (toolchain `stable`, profile `minimal`) se não existir.
  2. Adiciona o target `wasm32-unknown-unknown`.
  3. Instala `wasm-bindgen-cli` versão **`0.2.100`** (mesma versão da crate `wasm-bindgen` no `Cargo.toml`).
  4. Compila `crates/music-studio-wasm` em modo `--release`.
  5. Gera os bindings JS/TS em `src/wasm-pkg/`.

---

## 2. Criando e configurando o projeto na Vercel

1. Acesse a Vercel e clique em **Add New → Project**.
2. Importe o repositório GitHub `mateusdata/music-studio-tauri`.
3. Na tela de configuração (**Build and Deployment**):
   - **Framework Preset**: `Vite`
   - **Root Directory**: **deixe em branco** (raiz do repositório).
     > **Importante:** na importação, a Vercel pode detectar `src-tauri` como pasta Rust. **Não** selecione `src-tauri` como Root Directory, senão o `npm install` da raiz não roda e o build falha com `tsc: command not found`.
   - **Build Command**: `npm run build:web` (já vem preenchido via `vercel.json`).
   - **Output Directory**: `dist` (já vem preenchido via `vercel.json`).
   - **Environment Variables**: nenhuma obrigatória.
4. Clique em **Deploy**.

> O primeiro build leva cerca de **3 a 4 minutos** porque instala o Rust e o `wasm-bindgen-cli 0.2.100` no container da Vercel.

---

## 3. Configurando a branch de produção (atualização automática)

Para que todo `git push` na `main` atualize o site principal (`music-studio-tauri.vercel.app`) automaticamente:

1. No projeto na Vercel, abra **Settings** (menu lateral esquerdo).
2. Clique em **Environments** (logo acima de **Git**).
3. Clique em **Production**.
4. Em **Branch Tracking**, confirme que a branch está como **`main`** e clique em **Save**.

---

## 4. Testando o mesmo build localmente (opcional)

```bash
npm run build:web
npx vite preview
```

---

## 5. Resumo rápido dos problemas que evitamos

| Problema | Solução |
| --- | --- |
| `tsc: command not found` (exit 127) | Deixar **Root Directory** vazio (raiz, não `src-tauri`) + fallback `npm ci --include=dev` em `scripts/build-web.sh`. |
| Erro de versão do `wasm-bindgen` | Fixar `WASM_BINDGEN_VERSION="0.2.100"` em `scripts/build-wasm.sh`. |
| Arquivos pesados no Git | Manter `dist/`, `/target/` e `src/wasm-pkg/` no `.gitignore` — a Vercel gera tudo na hora do deploy. |
