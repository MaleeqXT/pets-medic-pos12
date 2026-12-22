<?php

use App\Http\Middleware\RequireActiveAccount;
use App\Http\Middleware\RequirePosAdmin;
use App\Mcp\Servers\PosServer;
use Laravel\Mcp\Facades\Mcp;

// The Claude connector: claude.ai → Settings → Connectors → Add custom connector → <site>/mcp.
// Claude signs in through Passport (the owner logs in on this site and allows it once). It sees both
// businesses and every branch (owner, 2026-12-22), so only an Admin login may use it; every tool
// only reads (App\Mcp\PosReader).
Mcp::oauthRoutes();
Mcp::web('/mcp', PosServer::class)->middleware(['auth:api', RequireActiveAccount::class, RequirePosAdmin::class, 'throttle:120,1']);
