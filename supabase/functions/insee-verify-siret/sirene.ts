// Sirene 3.11 public plan. O/O is necessary, never sufficient for contact.
// https://www.data.gouv.fr/dataservices/api-sirene-open-data
// https://static.insee.fr/api-sirene/Insee_API_publique_modalites_connexion.pdf
const endpoint = 'https://api.insee.fr/api-sirene/3.11/siret/';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const errors = {
  invalid: 'SIRET invalide (14 chiffres requis).',
  restricted: 'Les données de cette fiche ne sont pas diffusables ici.',
  unknown: 'Vérification incomplète. Ne pas utiliser cette fiche.',
  not_found: 'SIRET introuvable.',
  unavailable: 'Vérification Sirene indisponible.',
} as const;
function deny(status: keyof typeof errors) {
  return { valid: false, active: false, status, registryEligible: false, error: errors[status] } as const;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function isSiret(value: unknown): value is string {
  return typeof value === 'string' && /^\d{14}$/.test(value);
}
function field(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '[ND]' ? value.trim() || null : null;
}
function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === value;
}

// Never infer a closure from an absent field. Never copy a suppressed payload,
// an entrepreneur’s name or a provider error to this public response.
export function parseSirene(payload: unknown, siret: string, asOf = new Date().toISOString().slice(0, 10)) {
  if (!isSiret(siret)) return deny('invalid');
  if (!record(payload) || !isDate(asOf)) return deny('unknown');
  const header = payload.header;
  if (header !== undefined && (!record(header) || header.statut !== 200)) return deny('unknown');
  const e = payload.etablissement;
  if (!record(e) || e.siret !== siret || e.siren !== siret.slice(0, 9)) return deny('unknown');
  const u = e.uniteLegale;
  if (!record(u)) return deny('unknown');
  const diffusion = [e.statutDiffusionEtablissement, u.statutDiffusionUniteLegale];
  if (diffusion.some(d => d === 'P' || d === 'N')) return deny('restricted');
  if (!diffusion.every(d => d === 'O')) return deny('unknown');

  const history: unknown = e.periodesEtablissement;
  if (!Array.isArray(history) || !history.every(record)) return deny('unknown');
  const open = history.filter(p => p.dateFin === null);
  const p = open[0];
  if (open.length !== 1 || !p || !isDate(p.dateDebut) || p.dateDebut > asOf) return deny('unknown');
  const start = p.dateDebut;
  if (history.some(h => h !== p && (!isDate(h.dateFin) || h.dateFin >= start))) return deny('unknown');
  const state = p.etatAdministratifEtablissement;
  const unitState = u.etatAdministratifUniteLegale;
  if ((state !== 'A' && state !== 'F') || (unitState !== 'A' && unitState !== 'C') ||
      (state === 'A' && unitState !== 'A') ||
      (e.etatAdministratifEtablissement !== undefined && e.etatAdministratifEtablissement !== state)) {
    return deny('unknown');
  }

  const category = field(u.categorieJuridiqueUniteLegale);
  const organisation = !!category && /^[2-9]\d{3}$/.test(category);
  const name = organisation ? field(u.denominationUniteLegale) : null;
  const a: Record<string, unknown> = organisation && record(e.adresseEtablissement) ? e.adresseEtablissement : {};
  const active = state === 'A';
  return {
    valid: true,
    active,
    status: active ? 'active' : 'closed',
    registryEligible: active && !!name,
    diffusion: { etablissement: 'O', uniteLegale: 'O' },
    etablissement: {
      siret, siren: e.siren, denominationUniteLegale: name,
      categorieJuridique: category,
      activitePrincipaleEtablissement: field(p.activitePrincipaleEtablissement),
      dateCreationEtablissement: field(e.dateCreationEtablissement),
      etatAdministratifEtablissement: state,
      adresse: {
        numero: field(a.numeroVoieEtablissement),
        voie: [field(a.typeVoieEtablissement), field(a.libelleVoieEtablissement)].filter(Boolean).join(' ') || null,
        codePostal: field(a.codePostalEtablissement),
        commune: field(a.libelleCommuneEtablissement),
      },
    },
  } as const;
}

function json(body: ReturnType<typeof parseSirene>, status = 200) {
  return Response.json(body, { status, headers: cors });
}

export async function serveSirene(req: Request, apiKey: string | undefined, send = fetch): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json(deny('invalid'), 405);
  const body: unknown = await req.json().catch(() => null);
  if (!record(body) || !isSiret(body.siret)) return json(deny('invalid'), 400);
  if (!apiKey?.trim()) return json(deny('unavailable'), 503);
  try {
    const response = await send(endpoint + body.siret, {
      headers: { 'X-INSEE-Api-Key-Integration': apiKey, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      return json(deny(response.status === 404 ? 'not_found' : 'unavailable'));
    }
    return json(parseSirene(await response.json(), body.siret));
  } catch {
    return json(deny('unavailable'));
  }
}
