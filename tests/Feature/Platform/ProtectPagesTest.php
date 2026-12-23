<?php

namespace Tests\Feature\Platform;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ProtectPagesTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_page_tells_the_browser_what_it_may_not_do(): void
    {
        foreach ([route('login') => 200, url('/no-such-page') => 404] as $url => $status) {
            $response = $this->get($url)->assertStatus($status)
                ->assertHeader('X-Content-Type-Options', 'nosniff')->assertHeader('X-Frame-Options', 'SAMEORIGIN')
                ->assertHeader('Referrer-Policy', 'same-origin')->assertHeaderMissing('Strict-Transport-Security');
            $this->assertStringContainsString("frame-ancestors 'self'", $response->headers->get('Content-Security-Policy'));
        }

        $this->actingAs(User::factory()->create())->get(str_replace('http://', 'https://', route('dashboard')))
            ->assertOk()->assertHeader('Strict-Transport-Security', 'max-age=31536000');
    }
}
