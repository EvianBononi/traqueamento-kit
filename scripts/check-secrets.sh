#!/usr/bin/env bash
# Falha se algum arquivo rastreado pelo git contiver padrao de segredo.
# Sem git (pasta baixada em ZIP) ou sem nenhum arquivo rastreado, nao ha o que conferir:
# avisa e falha, em vez de responder "ok" sem ter olhado nada.
set -u
raiz="$(git rev-parse --show-toplevel 2>/dev/null)" || raiz=""
if [ -z "$raiz" ]; then
  echo "check:secrets NAO conferiu nada: esta pasta nao e um repositorio git (por exemplo, foi baixada em ZIP)." >&2
  echo "O comando so confere os arquivos que o git acompanha. Para conferir antes de publicar: git init, git add -A e rode de novo." >&2
  exit 2
fi
cd "$raiz"

# Um padrao por linha, entre aspas simples (os testes do instalador leem esta lista).
patterns=(
  # Meta: token da API de Conversoes
  'EAA[A-Za-z0-9]{20,}'
  # JWT (chaves anon e service_role do Supabase): cabecalho.conteudo, ou um pedaco longo sozinho
  'eyJ[A-Za-z0-9_-]{20,}\.eyJ'
  'eyJ[A-Za-z0-9_-]{60,}'
  # Anthropic e OpenAI: sk-ant-..., sk-proj-..., sk-...
  'sk-ant-[A-Za-z0-9-]{10,}'
  '(^|[^A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}'
  # Supabase: chave secreta nova e token pessoal de acesso
  'sb_secret_[A-Za-z0-9_-]{20,}'
  'sbp_[A-Za-z0-9_]{20,}'
  # Cloudflare: token ou chave de API escritos numa variavel, e os tokens com prefixo proprio
  '(CLOUDFLARE|CF)_(API_)?(TOKEN|KEY)[A-Z_]*[^A-Za-z0-9=:]{0,3}[=:][^A-Za-z0-9]{0,3}[A-Za-z0-9_-]{30,}'
  '(^|[^A-Za-z0-9_-])cf(ut|at|k)_[A-Za-z0-9_-]{30,}'
  '-----BEGIN [A-Z ]*PRIVATE KEY-----'
)

found=0
conferidos=0
while IFS= read -r -d '' f; do
  case "$f" in
    scripts/check-secrets.sh | *pnpm-lock.yaml | *package-lock.json | *yarn.lock) continue ;;
  esac
  [ -f "$f" ] || continue
  conferidos=$((conferidos + 1))
  for p in "${patterns[@]}"; do
    if grep -IEq -- "$p" "$f"; then
      echo "Possivel segredo em: $f (padrao: $p)" >&2
      found=1
    fi
  done
done < <(git ls-files -z)

if [ "$found" -ne 0 ]; then
  echo "check:secrets falhou: remova os segredos dos arquivos rastreados." >&2
  exit 1
fi
if [ "$conferidos" -eq 0 ]; then
  echo "check:secrets NAO conferiu nada: o git ainda nao acompanha nenhum arquivo desta pasta. Rode git add -A e tente de novo." >&2
  exit 2
fi
echo "check:secrets ok ($conferidos arquivos conferidos)"
