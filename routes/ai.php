<?php

use App\Http\Middleware\RequireActiveAccount;
use App\Mcp\Servers\PosServer;
use Laravel\Mcp\Facades\Mcp;

// The Claude connector: claude.ai → Settings → Connectors → Add custom connector → <site>/mcp.
// Claude signs in through Passport (the owner logs in on this site and allows it once); every tool
// only reads, and only what that account may see in the POS (App\Mcp\PosReader).
Mcp::oauthRoutes();
Mcp::web('/mcp', PosServer::class)->middleware(['auth:api', RequireActiveAccount::class, 'throttle:120,1']);
