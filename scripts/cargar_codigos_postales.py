"""Carga el Catálogo Nacional de Códigos Postales (Correos de México) en public.codigos_postales.

Uso: python3 scripts/cargar_codigos_postales.py CPdescarga.txt
El archivo se descarga de https://www.correosdemexico.gob.mx/SSLServicios/ConsultaCP/CodigoPostal_Exportar.aspx
(formato txt, viene en latin-1). Necesita SUPABASE_ACCESS_TOKEN y SUPABASE_PROJECT_REF. Reemplaza toda la tabla.
"""
import json, os, sys, urllib.request

def q(sql):
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{os.environ['SUPABASE_PROJECT_REF']}/database/query",
        data=json.dumps({'query': sql}).encode(), method='POST',
        headers={'Authorization': 'Bearer ' + os.environ['SUPABASE_ACCESS_TOKEN'], 'Content-Type': 'application/json', 'User-Agent': 'renovacell-cp-loader'})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()

def lit(s):
    return 'null' if s is None or s == '' else "'" + s.replace("'", "''") + "'"

def main(path):
    filas = []
    with open(path, encoding='latin-1') as f:
        for i, linea in enumerate(f):
            if i < 2:
                continue   # aviso de uso + encabezados
            c = linea.rstrip('\r\n').split('|')
            if len(c) < 14 or len(c[0]) != 5:
                continue
            filas.append((c[0], c[1], c[2], c[3], c[4], c[5], c[13]))
    q('truncate public.codigos_postales')
    for i in range(0, len(filas), 4000):
        vals = ','.join('(' + ','.join(lit(x) for x in r) + ')' for r in filas[i:i + 4000])
        q('insert into public.codigos_postales (cp, colonia, tipo, municipio, estado, ciudad, zona) values ' + vals)
        print(f'{min(i + 4000, len(filas))}/{len(filas)}', flush=True)

if __name__ == '__main__':
    main(sys.argv[1])
