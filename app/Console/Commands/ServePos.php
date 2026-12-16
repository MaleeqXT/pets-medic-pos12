<?php

namespace App\Console\Commands;

use Illuminate\Foundation\Console\ServeCommand;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Symfony\Component\Process\Process;

class ServePos extends ServeCommand
{
    protected $description = 'Serve Laravel and the Pets Medic POS practice app';

    public function handle()
    {
        if (! config('pos.practice')) {
            return parent::handle(); // Start Pets Medic.cmd: the real books run beside Laravel
        }
        $port = config('pos.practice_port');
        try {
            $health = Http::timeout(1)->get("http://127.0.0.1:{$port}/web/health");
            if ($health->successful() && $health->json('ok') === true && is_string($health->json('version'))) {
                return parent::handle();
            }
        } catch (ConnectionException) {
            // A practice server has yet to start.
        }

        $practice = new Process(
            ['node', 'src/web/practice.js', '--port', (string) $port],
            base_path(),
            ['POS_LARAVEL_URL' => 'http://127.0.0.1:'.$this->port(), 'POS_SESSION_COOKIE' => config('session.cookie')],
            timeout: 20,
        );
        try {
            $practice->start(fn ($type, $output) => $this->output->write($output));
            $startup = '';
            $ready = $practice->waitUntil(function ($type, $output) use (&$startup): bool {
                if ($type === Process::OUT) {
                    $startup .= $output;
                }

                return str_contains($startup, 'Pets Medic POS is running in the browser.');
            });
        } catch (RuntimeException $exception) {
            $this->components->error($exception->getMessage());

            return self::FAILURE;
        }

        if (! $ready) {
            $this->components->error('Could not start the POS practice server.');

            return self::FAILURE;
        }

        $practice->setTimeout(null);

        try {
            return parent::handle();
        } finally {
            $practice->stop(2);
        }
    }
}
