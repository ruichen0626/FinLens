import { createMopsHandler } from '../_shared/mops.mjs';

// Public financial reports only. This function never accesses member data.
Deno.serve(createMopsHandler());
