<?php

use App\Http\Middleware\CleanText;
use App\Http\Middleware\EndIdleSession;
use App\Http\Middleware\EnsureActive;
use App\Http\Middleware\ProtectPages;
use App\People\CreateAdministrator;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Session\Middleware\StartSession;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withCommands([CreateAdministrator::class])
    ->withMiddleware(function (Middleware $middleware): void {
        // Links in emails use the address of the request, so only the address in APP_URL is accepted.
        $middleware->trustHosts();
        $middleware->prepend(CleanText::class);
        $middleware->prepend(ProtectPages::class);
        // A changed password signs out every other device.
        $middleware->authenticateSessions();
        // On every web route, so it also covers account settings and Livewire actions.
        $middleware->web(append: [EnsureActive::class, EndIdleSession::class]);
        $middleware->appendToPriorityList(StartSession::class, EndIdleSession::class);
        $middleware->alias(['active' => EnsureActive::class]);
        $middleware->prependToPriorityList(SubstituteBindings::class, EnsureActive::class);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
