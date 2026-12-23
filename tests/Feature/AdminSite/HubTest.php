<?php

namespace Tests\Feature\AdminSite;

use App\Livewire\Admin\Site\Index;
use App\Livewire\Admin\SiteSettings;
use App\Models\SitePolicy;
use App\Models\User;
use App\Settings\Settings;
use App\Settings\SettingsRegistry;
use App\Support\Navigation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;
use Tests\TestCase;

class HubTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_people_who_manage_the_site_find_it(): void
    {
        $this->get(route('admin.index'))->assertRedirect(route('login'));
        $this->actingAs(User::factory()->create())->get(route('admin.index'))->assertNotFound();
        $this->actingAs(User::factory()->admin()->create())->get(route('admin.index'))->assertOk()
            ->assertSee(['Site administration', 'Notices', 'Site settings', 'Appearance', 'Reports']);
    }

    public function test_every_link_opens_for_an_admin_and_a_manager_sees_only_their_own(): void
    {
        $admin = User::factory()->admin()->create();
        $manager = User::factory()->manager()->create();
        $ours = fn (User $user) => array_filter(Navigation::admin($user), fn (array $item) => in_array($item['route'],
            ['admin.settings.page', 'admin.plugins', 'admin.audit', 'admin.config-changes', 'admin.security'], true));

        $this->assertCount(count(SettingsRegistry::pages()) + 4, $ours($admin));
        $this->assertSame([], $ours($manager));

        foreach (['admin.plugins', 'admin.audit', 'admin.config-changes', 'admin.security', 'admin.audit.export'] as $route) {
            $this->actingAs($manager)->get(route($route))->assertForbidden();
            $this->actingAs($admin)->get(route($route))->assertOk();
        }
    }

    public function test_tabs_come_from_the_address_and_an_unknown_one_opens_the_first(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        $this->get('/admin?tab=appearance')->assertOk()->assertSee(['Theme settings', 'Logos'])->assertDontSee('Site security settings');
        $this->get('/admin?tab=nothing')->assertOk()->assertSee('Site security settings');
    }

    public function test_the_trail_names_the_open_tab_or_the_search(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        Livewire::withQueryParams(['tab' => 'appearance'])->test(Index::class)
            ->assertSeeInOrder(['aria-label="Breadcrumb"', 'Home', 'Site administration', 'aria-current="page"', 'Appearance', '<h1'], false);
        Livewire::withQueryParams(['q' => 'zebra'])->test(Index::class)
            ->assertSeeInOrder(['aria-label="Breadcrumb"', 'Site administration', 'aria-current="page"', 'Search results', '<h1'], false);
    }

    public function test_every_admin_page_shows_its_tab_in_the_trail(): void
    {
        $this->actingAs($admin = User::factory()->admin()->create());

        foreach (Navigation::admin($admin) as $item) {
            $this->get(route($item['route'], $item['params'] ?? []))->assertOk()
                ->assertSeeInOrder(['aria-label="Breadcrumb"', 'Site administration', route('admin.index', ['tab' => strtolower($item['tab'])]), 'aria-current="page"'], false);
        }
    }

    public function test_search_finds_pages_and_settings_and_saves_in_place(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        $this->get('/admin?q=SECURITY+settings')->assertSee('Search results for: SECURITY settings')->assertSee(route('admin.settings.page', 'security'));
        $this->get('/admin?q=email+reply')->assertSee('Reply address')->assertDontSee('Sender name');
        $this->get('/admin?q=zebra')->assertSee('No results for zebra');
        $this->get('/admin?q=maintenance')->assertSee('Server /')->assertDontSee('Server / Server');

        Livewire::test(SiteSettings::class, ['page' => 'email', 'only' => ['mail_reply_to']])
            ->set('values.mail_from_name', 'Not shown here')->set('values.mail_reply_to', 'office@example.com')
            ->call('save')->assertHasNoErrors();
        $this->assertSame('office@example.com', Settings::get('mail_reply_to'));
        $this->assertNull(Settings::get('mail_from_name'));
    }

    public function test_a_manager_never_finds_settings_by_searching(): void
    {
        $this->actingAs(User::factory()->manager()->create());

        $this->get('/admin?q=reply')->assertOk()->assertSee('No results for reply')->assertDontSee('Reply address');
        // Notices are for admins. An empty list would tell a manager that all is well.
        Settings::set('maintenance_message', 'Back soon');
        $this->get('/admin')->assertOk()->assertDontSee(['Passwords travel unencrypted', 'Notices', 'Nothing needs your attention']);
    }

    public function test_notices_name_what_needs_attention(): void
    {
        $this->actingAs($admin = User::factory()->admin()->create());
        $page = Livewire::test(Index::class)->assertSee(['No task has run in the last 24 hours', 'Email is only written to a file'])
            ->assertSee(['href="'.route('admin.tasks').'"', 'href="'.route('admin.settings.page', 'email').'"'], false)
            ->assertDontSee(['Only administrators can use the site', 'data request', 'is a draft']);

        Settings::set('maintenance_mode', true);
        DB::table('data_requests')->insert(['user_id' => $admin->id, 'requested_by' => $admin->id, 'type' => 'export', 'status' => 'pending']);
        SitePolicy::factory()->create(['status' => 'draft']);
        SitePolicy::factory()->create(['status' => 'active']);
        DB::table('scheduled_runs')->insert(['task' => 'x', 'started_at' => now()->subHour()]);

        $page->call('$refresh')->assertSee(['Only administrators can use the site', '1 data request is waiting', '1 policy is a draft'])->assertDontSee('No task has run');
    }
}
