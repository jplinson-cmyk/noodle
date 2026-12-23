<?php

namespace Tests\Feature\Interface;

use App\Livewire\Settings\Profile;
use App\Models\User;
use App\Settings\Settings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Livewire\Livewire;
use Tests\TestCase;

class PagesTest extends TestCase
{
    use RefreshDatabase;

    public function test_front_page_shows_the_site_name_and_the_right_way_in(): void
    {
        Settings::set('site_name', 'Harbour <School>');
        Settings::set('support_email', 'help@school.example');

        $this->get(route('home'))
            ->assertOk()
            ->assertSee('Harbour <School>')
            ->assertSee(route('login'))
            ->assertSee('mailto:help@school.example', false)
            ->assertDontSee('Go to dashboard');

        $this->actingAs(User::factory()->create())->get(route('home'))->assertSee('Go to dashboard')->assertDontSee(route('login'));
    }

    public function test_adm_2_the_site_name_is_on_sign_in_and_app_pages(): void
    {
        Settings::set('site_name', 'Harbour School');

        foreach (['login', 'password.request'] as $route) {
            $this->get(route($route))->assertOk()->assertSee('Harbour School');
        }

        $this->actingAs(User::factory()->create());

        foreach (['dashboard', 'calendar', 'notifications.index', 'profile.edit', 'appearance.edit'] as $route) {
            $this->get(route($route))
                ->assertOk()
                ->assertSee('Harbour School')
                ->assertSee('Skip to content')
                ->assertSee('<main id="main"', false);
        }
    }

    public function test_admin_links_show_only_to_people_who_may_use_them(): void
    {
        $this->actingAs(User::factory()->admin()->create())->get(route('dashboard'))->assertSee('Site administration')->assertSee('href="'.route(Route::has('admin.index') ? 'admin.index' : 'admin.users.index').'"', false);

        $this->actingAs(User::factory()->create())->get(route('dashboard'))->assertDontSee('Site administration')->assertDontSee('/admin/');
    }

    public function test_a_flashed_status_is_shown_once(): void
    {
        $this->actingAs(User::factory()->create())->withSession(['_flash' => ['old' => ['status'], 'new' => []], 'status' => 'Course saved.'])
            ->get(route('dashboard'))
            ->assertSee('Course saved.');

        $this->get(route('dashboard'))->assertDontSee('Course saved.');
    }

    public function test_a_suspended_person_cannot_use_pages(): void
    {
        $user = User::factory()->suspended()->create();

        foreach (['dashboard', 'calendar', 'notifications.index', 'profile.edit'] as $route) {
            $this->actingAs($user)->get(route($route))->assertRedirect();
            $this->assertGuest();
        }
    }

    public function test_a_page_opened_before_a_suspension_cannot_act_after_it(): void
    {
        $user = User::factory()->create();
        $page = $this->actingAs($user)->get(route('profile.edit'))->assertOk()->getContent();
        preg_match('/wire:snapshot="([^"]*settings\.profile[^"]*)"/', $page, $snapshot);

        // A real request, because Livewire::test() skips the web middleware. The Accept header is what a browser sends here.
        $save = fn (string $name) => $this->withHeader('X-Livewire', '1')->postJson(app('livewire')->getUpdateUri(), ['components' => [[
            'snapshot' => html_entity_decode($snapshot[1], ENT_QUOTES),
            'updates' => ['name' => $name],
            'calls' => [['method' => 'updateProfileInformation', 'params' => [], 'metadata' => []]],
        ]]], ['Accept' => '*/*']);

        $save('Before')->assertOk();
        $this->assertSame('Before', $user->refresh()->name);

        $user->forceFill(['suspended_at' => now()])->save();

        $save('After')->assertRedirect(route('login'));
        $this->assertGuest();
        $this->assertSame('Before', $user->fresh()->name);
    }

    public function test_the_profile_never_saves_for_someone_else(): void
    {
        $other = User::factory()->create(['name' => 'Other Person']);

        Livewire::actingAs(User::factory()->create())->test(Profile::class)
            ->set('name', 'Changed')
            ->call('updateProfileInformation', $other->id)
            ->assertHasNoErrors();

        $this->assertSame('Other Person', $other->fresh()->name);
    }

    public function test_every_light_or_dark_choice_has_a_visible_label(): void
    {
        $this->actingAs(User::factory()->create())->get(route('appearance.edit'))
            ->assertSeeInOrder(['value="light"', 'Light', 'value="dark"', 'Dark', 'value="system"', 'Same as device'], false);
    }
}
