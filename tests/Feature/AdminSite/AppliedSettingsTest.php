<?php

namespace Tests\Feature\AdminSite;

use App\Models\User;
use App\Settings\ApplySettings;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AppliedSettingsTest extends TestCase
{
    use RefreshDatabase;

    public function test_log_in_stops_after_the_chosen_number_of_tries_for_the_chosen_time(): void
    {
        Settings::set('lockout_attempts', 3);
        Settings::set('lockout_minutes', 30);
        $user = User::factory()->create();
        $try = fn (string $password) => $this->post(route('login.store'), ['email' => $user->email, 'password' => $password]);

        foreach (range(1, 3) as $n) {
            $try('wrong')->assertRedirect();
        }
        $try('password')->assertTooManyRequests();
        $this->travel(29)->minutes();
        $try('password')->assertTooManyRequests();
        $this->assertGuest();
        $this->travel(2)->minutes();
        $try('password')->assertRedirect();
        $this->assertAuthenticated();
    }

    public function test_only_failed_tries_count_and_the_page_names_the_real_wait(): void
    {
        Settings::set('lockout_attempts', 3);
        Settings::set('lockout_minutes', 30);
        $user = User::factory()->create();
        $try = fn (string $password) => $this->post(route('login.store'), ['email' => $user->email, 'password' => $password]);

        foreach (range(1, 6) as $n) {
            $try('password')->assertRedirect();
            $this->assertAuthenticated();
            auth()->logout();
        }

        foreach (range(1, 3) as $n) {
            $try('wrong')->assertRedirect();
        }
        $this->travel(10)->minutes();
        $try('password')->assertTooManyRequests()->assertSee('Try again in 20 minutes.');
    }

    public function test_the_session_length_and_the_start_page_follow_the_settings(): void
    {
        Settings::set('session_timeout_minutes', 45);
        Settings::set('default_home', 'site');
        $user = User::factory()->create();

        $response = $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])->assertRedirect('/');

        $this->assertSame(45, config('session.lifetime'));
        $this->assertEqualsWithDelta(now()->addMinutes(45)->timestamp, $response->getCookie(config('session.cookie'))->getExpiresTime(), 5);
    }

    public function test_nobody_starts_on_a_my_courses_page_that_is_off(): void
    {
        $user = User::factory()->create();
        Settings::set('default_home', 'courses');
        $this->assertSame('my.courses', ApplySettings::homeRoute());

        Settings::set('my_courses_enabled', false);
        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])->assertRedirect(route('dashboard', absolute: false));
    }

    public function test_new_people_start_with_the_site_defaults(): void
    {
        Settings::set('default_email_notifications', false);
        Settings::set('default_country', 'PH');
        $new = User::create(['name' => 'New', 'email' => 'new@example.com', 'password' => 'secret-secret'])->fresh();
        $this->assertFalse($new->email_notifications);
        $this->assertSame('PH', $new->country);

        $own = User::factory()->create(['country' => 'FR'])->fresh();
        $this->assertSame('FR', $own->country);
    }
}
