Bullcrest Trade — frontend copy cleanup

Apply these files over the matching paths in the project.

This patch removes demo/test/practice/simulation wording from user-facing frontend copy.
It does not change Supabase schemas, RPC names, trading calculations, payment processing,
wallet configuration, authentication, or account data.

Important: withdrawal copy now accurately says that the account ledger entry is recorded
and that this UI action does not initiate a blockchain transfer. It does not claim that
an on-chain payment has been sent.
