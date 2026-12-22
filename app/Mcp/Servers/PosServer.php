<?php

namespace App\Mcp\Servers;

use App\Mcp\Tools\AccountLedger;
use App\Mcp\Tools\Balances;
use App\Mcp\Tools\BranchesStatus;
use App\Mcp\Tools\DayEntries;
use App\Mcp\Tools\FindAccounts;
use App\Mcp\Tools\SalesSummary;
use App\Mcp\Tools\StockLevels;
use Laravel\Mcp\Server;
use Laravel\Mcp\Server\Attributes\Instructions;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Attributes\Version;

#[Name('Pets Medic POS')]
#[Version('1.0.0')]
#[Instructions('Read-only access to the books of The Pets Medic (clinics: Satellite Town ST, Queens Road QR, Bhalwal BH) and Khosa Traders (KT), as each branch PC last sent them. Amounts are Pakistani rupees (Rs); never shorten them. For a ledger: find_accounts first, then account_ledger. Nothing can be changed through this connector: entries are made at the POS. Say when a branch last sent its books if the answer depends on recent entries.')]
class PosServer extends Server
{
    protected array $tools = [
        BranchesStatus::class,
        FindAccounts::class,
        AccountLedger::class,
        Balances::class,
        SalesSummary::class,
        DayEntries::class,
        StockLevels::class,
    ];
}
