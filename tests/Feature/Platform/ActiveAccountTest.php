<?php

namespace Tests\Feature\Platform;

use App\Http\Middleware\EnsureActive;
use App\Models\User;
use Illuminate\Auth\Middleware\Authenticate;
use Illuminate\Auth\Middleware\EnsureEmailIsVerified;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Routing\Middleware\ValidateSignature;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Tests\TestCase;

class ActiveAccountTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_suspended_person_is_signed_out_on_the_next_request(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user)->get('/files/1')->assertNotFound();

        $user->forceFill(['suspended_at' => now()])->save();

        foreach (['/files/1', route('profile.edit')] as $url) {
            $this->actingAs($user)->get($url)->assertRedirect(route('login'))->assertSessionHasErrors('email');
            $this->assertGuest();
        }

        $user->forceFill(['suspended_at' => null])->save();
        $this->actingAs($user)->get('/files/1')->assertNotFound();
    }

    public function test_an_erased_person_is_signed_out_too(): void
    {
        $user = User::factory()->create();
        $user->forceFill(['erased_at' => now()])->save();

        $this->actingAs($user)->getJson('/files/1')->assertForbidden();
        $this->assertGuest();
    }

    public function test_signing_in_does_not_let_a_suspended_person_stay(): void
    {
        $user = User::factory()->suspended()->create();

        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password']);
        $this->get('/files/1')->assertRedirect(route('login'));
        $this->assertGuest();
    }

    public function test_livewire_actions_go_through_the_same_check(): void
    {
        $update = collect(Route::getRoutes())->sole(fn ($route) => str_ends_with((string) $route->getName(), 'livewire.update'));

        $this->assertContains(EnsureActive::class, Route::gatherRouteMiddleware($update));
    }

    public function test_every_module_route_needs_a_verified_active_person(): void
    {
        $group = ['web', 'auth', 'verified', 'active'];
        $checked = 0;

        foreach (Route::getRoutes() as $route) {
            // This list ignores withoutMiddleware(), so it finds every module route, exempted or not.
            // Outside tools call the lti ones without a session; each checks its own proof (LtiTest).
            // The log in page shows the site pictures, and a calendar feed has a secret address (CalendarEventsTest).
            if (array_diff($group, $route->gatherMiddleware()) || Str::startsWith($route->uri(), 'lti/') || $route->named('site.image', 'calendar.feed')) {
                continue;
            }

            // This one is what a request really goes through.
            $missing = array_diff(Route::resolveMiddleware($group), Route::gatherRouteMiddleware($route));
            // An invited person cannot sign in yet. The signed link is their proof.
            // Policies are public, and the two-step challenge and the forgotten password are part of signing in.
            $allowed = $route->uri() === 'invitations/{user}/{key}' || $route->named('policies.index', 'policies.show', 'two-factor.login', 'two-factor.login.store', 'password.email')
                ? [Authenticate::class, EnsureEmailIsVerified::class, EnsureActive::class]
                : [];
            $this->assertEqualsCanonicalizing($allowed, array_values($missing), $route->uri());
            $checked++;
        }

        $this->assertGreaterThan(20, $checked);
    }

    public function test_signed_out_visitors_reach_only_the_public_pages(): void
    {
        $public = ['home', 'login', 'register', 'password.request', 'password.reset', 'invitations.show',
            'policies.index', 'policies.show', 'two-factor.login', 'site.image', 'calendar.feed'];

        foreach (Route::getRoutes() as $route) {
            if (! in_array('GET', $route->methods())
                || in_array($route->getName(), $public)
                || $route->uri() === 'up'
                || $route->isFallback // only says "Page not found"
                || Str::startsWith($route->uri(), ['livewire-', 'flux/', 'lti/'])) {
                continue;
            }

            $guarded = collect(Route::gatherRouteMiddleware($route))->contains(
                fn ($middleware): bool => is_string($middleware) && Str::startsWith($middleware, [Authenticate::class, ValidateSignature::class]),
            );
            $this->assertTrue($guarded, "[{$route->uri()}] is open to signed-out visitors.");
        }
    }
}
