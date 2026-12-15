import { serveSirene } from './sirene.ts';

Deno.serve((request: Request) => serveSirene(request, Deno.env.get('INSEE_API_KEY')));
