#!/usr/bin/env bash
# ============================================================================
# BanBajío / CyberSource · cargar las llaves y dejar el cobro con tarjeta listo.
#
# Te va pidiendo cada dato del correo del banco, COMPRUEBA las llaves contra
# CyberSource antes de guardarlas (una consulta de solo lectura: no mueve dinero)
# y hasta entonces las sube a Supabase y despliega las funciones.
#
# El "Shared secret" no se ve mientras lo pegas ni queda en el historial, y el
# archivo temporal se borra siempre, aunque cortes con Ctrl-C.
#
#   bash scripts/banbajio-llaves.sh
# ============================================================================
set -u
cd "$(dirname "$0")/.." || exit 1

ENVF=""
limpiar() { [ -n "$ENVF" ] && rm -f "$ENVF"; }
trap limpiar EXIT INT TERM

echo
echo "─────────────────────────────────────────────────────────────"
echo " Llaves de BanBajío (CyberSource)"
echo "─────────────────────────────────────────────────────────────"
echo " Ten a la mano el correo del banco con la tabla de credenciales."
echo " Del correo NO se usan aquí: la Afiliación ni los tres valores"
echo " de 3DS (Org Unit Id, Api Key 3DS, Api Identifier). El 3DS del"
echo " sistema va por la API REST, no por Cardinal."
echo

# ── 1. Ambiente ─────────────────────────────────────────────────────────────
AMB=""
while [ -z "$AMB" ]; do
  echo "¿Qué llaves vas a cargar?"
  echo "   1) Producción  (modo LIVE · cobra de verdad)"
  echo "   2) Pruebas     (sandbox · tarjetas de prueba)"
  read -r -p "   Elige 1 o 2: " OP
  case "$OP" in
    1) AMB="production";;
    2) AMB="test";;
    *) echo "   Escribe 1 o 2."; echo;;
  esac
done
[ "$AMB" = "production" ] && PRE="CS_LIVE_" || PRE="CS_"
[ "$AMB" = "production" ] && HOST="api.cybersource.com" || HOST="apitest.cybersource.com"
echo

# ── 2. Los tres datos ───────────────────────────────────────────────────────
MID=""
while [ -z "$MID" ]; do
  read -r -p "Id organización (p. ej. bb_farm_renov): " MID
  MID="$(printf '%s' "$MID" | tr -d '[:space:]')"
done

KID=""
while :; do
  read -r -p "Llave Rest «Key»: " KID
  KID="$(printf '%s' "$KID" | tr -d '[:space:]')"
  case "$KID" in
    [0-9a-fA-F]*-*-*-*-*) break;;
    *) echo "   Eso no parece una Key (va con guiones, como 04d0afee-74b2-4a0a-98b5-1f7996d0a3b4).";;
  esac
done

SEC=""
while :; do
  read -rs -p "Shared secret (no se verá al pegarlo): " SEC; echo
  SEC="$(printf '%s' "$SEC" | tr -d '[:space:]')"
  LEN=${#SEC}
  if [ "$LEN" -lt 24 ]; then echo "   Muy corto ($LEN). Copia el valor completo, termina en «=»."; continue; fi
  if [ $((LEN % 4)) -ne 0 ]; then echo "   Le falta o le sobra algún carácter ($LEN). Cópialo otra vez completo."; continue; fi
  break
done
echo

# ── 3. Comprobar contra CyberSource ANTES de guardar ────────────────────────
echo "Preguntándole a CyberSource si las acepta…"
RES="$(CS_H="$HOST" CS_M="$MID" CS_K="$KID" CS_S="$SEC" node --input-type=module -e '
import { webcrypto as c } from "node:crypto"
const H=process.env.CS_H, M=process.env.CS_M, K=process.env.CS_K, S=process.env.CS_S
const R="/tss/v2/transactions/000000000000000000000000"
const d=new Date().toUTCString()
const cadena=[`host: ${H}`,`date: ${d}`,`request-target: get ${R}`,`v-c-merchant-id: ${M}`].join("\n")
let key
try { key = await c.subtle.importKey("raw", new Uint8Array(Buffer.from(S,"base64")), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]) }
catch { console.log("SECRETO_INVALIDO"); process.exit(0) }
const sig=Buffer.from(await c.subtle.sign("HMAC",key,new TextEncoder().encode(cadena))).toString("base64")
try {
  const r=await fetch(`https://${H}${R}`,{headers:{"v-c-merchant-id":M,"Date":d,"Host":H,
    "Signature":`keyid="${K}", algorithm="HmacSHA256", headers="host date request-target v-c-merchant-id", signature="${sig}"`,
    "Accept":"application/hal+json;charset=utf-8"}})
  console.log(r.status===401||r.status===403 ? "RECHAZADAS" : r.status<500 ? "OK" : "BANCO_CAIDO")
} catch { console.log("SIN_INTERNET") }
' 2>/dev/null)"

case "$RES" in
  OK) echo "   ✓ El banco aceptó las llaves.";;
  RECHAZADAS)
    echo "   ✗ El banco NO las aceptó (firma rechazada)."
    echo "     Casi siempre es un carácter mal copiado del Shared secret:"
    echo "     ojo con la I mayúscula contra la l minúscula, y la O contra el 0."
    echo "     No se guardó nada. Vuelve a correr el script."; exit 1;;
  SECRETO_INVALIDO)
    echo "   ✗ El Shared secret no es un valor válido. No se guardó nada."; exit 1;;
  SIN_INTERNET) echo "   ✗ No hubo conexión con CyberSource. No se guardó nada."; exit 1;;
  *) echo "   ✗ No se pudo comprobar (¿el banco está caído?). No se guardó nada."; exit 1;;
esac
echo

# ── 4. Permiso de pruebas con el público cerrado ────────────────────────────
PRUEBAS=""
if [ "$AMB" = "production" ]; then
  echo "¿Dejar que una cuenta INTERNA cobre con tarjeta real aunque"
  echo "«Pagos en línea» esté apagado? (es lo que pide el banco para liberar;"
  echo " ningún doctor ve el botón de tarjeta)"
  read -r -p "   s/n: " R
  case "$R" in [sSyY]*) PRUEBAS="on";; *) PRUEBAS="";; esac
  echo
fi

# ── 5. Guardar y desplegar ──────────────────────────────────────────────────
echo "Se va a guardar en Supabase:"
printf '   %-22s = %s\n' "CS_API_ENV" "$AMB"
printf '   %-22s = %s\n' "${PRE}MERCHANT_ID" "$MID"
printf '   %-22s = %s\n' "${PRE}KEY_ID" "$KID"
printf '   %-22s = %s\n' "${PRE}SHARED_SECRET" "(oculto)"
[ -n "$PRUEBAS" ] && printf '   %-22s = %s\n' "CS_LIVE_PRUEBAS" "on"
read -r -p "¿Le seguimos? (s/n): " R
case "$R" in [sSyY]*) ;; *) echo "Cancelado. No se guardó nada."; exit 0;; esac

ENVF="$(mktemp)"; chmod 600 "$ENVF"
{
  printf 'CS_API_ENV="%s"\n' "$AMB"
  printf '%sMERCHANT_ID="%s"\n' "$PRE" "$MID"
  printf '%sKEY_ID="%s"\n' "$PRE" "$KID"
  printf '%sSHARED_SECRET="%s"\n' "$PRE" "$SEC"
  [ -n "$PRUEBAS" ] && printf 'CS_LIVE_PRUEBAS="on"\n'
} > "$ENVF"

supabase secrets set --env-file "$ENVF" || { echo "✗ No se pudieron guardar los secretos."; exit 1; }
limpiar; ENVF=""
echo

echo "Desplegando las funciones de cobro…"
for f in cs-capture-context cs-3ds cs-pago cs-conciliar; do
  printf '   %-20s' "$f"
  if supabase functions deploy "$f" >/dev/null 2>&1; then echo "ok"; else echo "FALLÓ"; fi
done

echo
echo "─────────────────────────────────────────────────────────────"
echo " Listo. El sistema ya cobra contra CyberSource ($AMB)."
if [ "$AMB" = "production" ]; then
  echo
  echo " Falta, y no lo hace este script:"
  echo "  · Hacer un cobro real con tarjeta desde una cuenta interna"
  echo "    y confirmárselo al banco para que libere la afiliación."
  echo "  · Cuando liberen: prender «Pagos en línea» en Configuración"
  echo "    y quitar el permiso de pruebas con:"
  echo "       supabase secrets unset CS_LIVE_PRUEBAS"
  echo
  echo " Mientras «Pagos en línea» esté apagado, ningún doctor ve"
  echo " el botón de tarjeta."
fi
echo "─────────────────────────────────────────────────────────────"
