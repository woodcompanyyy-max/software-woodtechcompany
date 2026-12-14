#!/bin/sh
# Build da Vercel: copia os arquivos do site para public/ e gera js/config.js.
#
# Com banco: cadastre SUPABASE_URL e SUPABASE_ANON_KEY em
#   Vercel > Project > Settings > Environment Variables.
# Sem essas duas variáveis, o site sobe em MODO LOCAL: sem banco, cada navegador guarda os próprios dados
# (qualquer e-mail e senha entram). Quando as variáveis forem cadastradas, o próximo deploy passa a usar o banco.
set -e

if [ -n "$SUPABASE_URL" ] && [ -n "$SUPABASE_ANON_KEY" ]; then
  MODO_LOCAL=false
elif [ -z "$SUPABASE_URL" ] && [ -z "$SUPABASE_ANON_KEY" ]; then
  MODO_LOCAL=true
  echo "AVISO: SUPABASE_URL e SUPABASE_ANON_KEY não definidas. Publicando em MODO LOCAL (sem banco)."
else
  echo "Erro: defina as DUAS variáveis, SUPABASE_URL e SUPABASE_ANON_KEY, ou nenhuma (modo local)." >&2
  exit 1
fi

rm -rf public
mkdir -p public/financeiro
cp -r index.html app.html financeiro.html css js img public/
cp financeiro/ponte.js public/financeiro/
rm -f public/js/config.js

printf "export const SUPABASE_URL = '%s';\nexport const SUPABASE_ANON_KEY = '%s';\nexport const MODO_LOCAL = %s;\n" \
  "$SUPABASE_URL" "$SUPABASE_ANON_KEY" "$MODO_LOCAL" > public/js/config.js

echo "Build ok: public/ gerado (modo local: $MODO_LOCAL)"
