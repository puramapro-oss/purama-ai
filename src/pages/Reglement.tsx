// ─── /reglement · Règlements Purama + preuve blockchain publique (V4.1) ──
import { useState, useEffect } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Scale, ShieldCheck, Clock, Hash, ExternalLink, Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

type Reglement = Pick<Database['public']['Tables']['reglements']['Row'],
  'id' | 'version' | 'type' | 'content_hash' | 'opentimestamps_proof' | 'blockchain' | 'published_at' | 'content_url'>;

interface VerifyState {
  loading: boolean;
  hashMatches?: boolean;
  error?: string;
}

const TYPE_LABELS: Record<Reglement['type'], { label: string; color: string }> = {
  jeu_concours: { label: 'Jeu-concours', color: 'bg-cyan-500/20 text-cyan-400' },
  prime: { label: 'Prime de bienvenue', color: 'bg-emerald-500/20 text-emerald-400' },
  bourse: { label: "Bourse d'inclusion", color: 'bg-purple-500/20 text-purple-400' },
  cgv: { label: 'CGV', color: 'bg-amber-500/20 text-amber-400' },
};

export default function Reglement() {
  const [reglements, setReglements] = useState<Reglement[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState<Record<string, VerifyState>>({});

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    (async () => {
      try {
        const { data, error } = await supabase
          .schema('public')
          .from('reglements')
          .select('id, version, type, content_hash, opentimestamps_proof, blockchain, published_at, content_url')
          .order('published_at', { ascending: false });
        if (error) throw error;
        if (!cancelled) setReglements(data ?? []);
      } catch {
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [loadAttempt]);

  const verify = async (id: string) => {
    setVerifying((v) => ({ ...v, [id]: { loading: true } }));
    try {
      const { data, error } = await supabase.functions.invoke('reglement-verify', { body: { id } });
      if (error) throw error;
      if (typeof data?.hash_matches !== 'boolean') throw new Error('Résultat de vérification indisponible.');
      setVerifying((v) => ({ ...v, [id]: { loading: false, hashMatches: data.hash_matches } }));
    } catch (e) {
      setVerifying((v) => ({ ...v, [id]: { loading: false, error: (e as Error).message } }));
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground py-12 px-4">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center gap-3 mb-4">
          <Scale className="w-8 h-8 text-accent-cyan" />
          <h1 className="text-3xl sm:text-4xl font-orbitron font-bold">Règlements Purama</h1>
        </div>
        <p className="text-muted-foreground mb-2">
          Consulte les règlements des jeux-concours, primes et bourses, ainsi que les conditions générales publiées.
        </p>
        <p className="text-xs text-muted-foreground mb-10">
          Pour les conditions de participation et de remboursement des frais, consulte le règlement de l’opération. Besoin d’aide ?{' '}
          <a href="/aide" className="underline text-accent-cyan">/aide</a>
        </p>

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-accent-cyan" />
          </div>
        ) : loadError ? (
          <Card role="alert">
            <CardContent className="p-10 text-center space-y-4">
              <p>Impossible de charger les règlements.</p>
              <Button variant="outline" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Réessayer</Button>
            </CardContent>
          </Card>
        ) : reglements.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center text-muted-foreground">
              Aucun règlement publié pour le moment.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {reglements.map((r) => {
              const v = verifying[r.id];
              const typeLabel = TYPE_LABELS[r.type] ?? { label: r.type, color: 'bg-secondary text-foreground' };
              return (
                <Card key={r.id} className="bg-secondary/30 border-accent-cyan/10">
                  <CardContent className="p-5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                      <div className="flex items-center gap-3">
                        <Badge className={typeLabel.color}>{typeLabel.label}</Badge>
                        <span className="font-mono text-sm">v{r.version}</span>
                        <span className="text-xs text-muted-foreground">
                          <Clock className="inline w-3 h-3 mr-1" />
                          {r.published_at ? new Date(r.published_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : 'Date de publication indisponible'}
                        </span>
                      </div>
                      {r.content_url && (
                        <a href={r.content_url} target="_blank" rel="noopener noreferrer" className="text-sm text-accent-cyan hover:underline inline-flex items-center gap-1">
                          Voir le PDF <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>

                    <div className="flex items-start gap-2 text-xs text-muted-foreground mb-3">
                      <Hash className="w-3 h-3 mt-0.5 shrink-0" />
                      <code className="font-mono break-all">{r.content_hash}</code>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => verify(r.id)}
                        disabled={v?.loading || !r.opentimestamps_proof}
                      >
                        {v?.loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4 mr-1" />}
                        {r.opentimestamps_proof ? 'Vérifier l’empreinte' : 'Preuve en attente'}
                      </Button>
                      {v?.hashMatches === true && (
                        <span role="status" className="text-emerald-400 text-sm">
                          Empreinte conforme au texte enregistré. Horodatage Bitcoin non confirmé.
                        </span>
                      )}
                      {v?.hashMatches === false && (
                        <span role="alert" className="text-red-400 text-sm">
                          Empreinte différente de celle du texte enregistré.
                        </span>
                      )}
                      {v?.error && (
                        <span role="alert" className="text-red-400 text-sm">{v.error}</span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        <div className="mt-12 p-6 rounded-lg border border-accent-purple/20 bg-accent-purple/5">
          <h2 className="font-orbitron font-bold mb-2">Avant de participer</h2>
          <p className="text-sm text-muted-foreground">
            Vérifie le nom et les coordonnées de l’organisateur dans le règlement de l’opération.
          </p>
          <p className="text-sm text-muted-foreground mt-3">
            La vérification compare l’empreinte SHA-256 du texte enregistré à celle publiée ici.
            Un horodatage Bitcoin nécessite en plus la vérification de la preuve OpenTimestamps.
          </p>
        </div>
      </div>
    </div>
  );
}
