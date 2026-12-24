<?php

namespace Tests\Feature\AdminSite;

use App\Livewire\Admin\SiteSettings;
use App\Models\AuditEvent;
use App\Models\User;
use App\Settings\Settings;
use App\Settings\SettingsRegistry;
use App\Settings\SiteImages;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class SettingsPagesTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{0: string}> */
    public static function names(): array
    {
        return collect(['site', 'front-page', 'location', 'security', 'sign-in', 'features', 'course-defaults', 'backup-defaults', 'grades', 'theme', 'logos', 'navigation', 'email', 'maintenance', 'cleanup', 'privacy'])
            ->mapWithKeys(fn (string $name) => [$name => [$name]])->all();
    }

    #[DataProvider('names')]
    public function test_each_page_opens_and_saves_its_own_defaults(string $name): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $this->get(route('admin.settings.page', $name))->assertOk()->assertSee(__(SettingsRegistry::get($name)['label']));

        Livewire::test(SiteSettings::class, ['page' => $name])->call('save')->assertHasNoErrors();

        foreach (array_keys(SettingsRegistry::get($name)['fields']) as $key) {
            if ($key !== 'max_upload_mb') {
                $this->assertSame(Settings::DEFAULTS[$key], Settings::get($key), $key);
            }
        }
    }

    public function test_every_setting_is_on_exactly_one_page(): void
    {
        $keys = collect(SettingsRegistry::pages())->flatMap(fn (array $page) => array_keys($page['fields']));

        $this->assertSame($keys->count(), $keys->unique()->count());
        $this->assertSame([], $keys->diff(array_keys(Settings::DEFAULTS))->values()->all());
        // These two have a page of their own.
        $this->assertSame(['disabled_activity_types', 'theme'], collect(array_keys(Settings::DEFAULTS))->diff($keys)->values()->all());
    }

    public function test_only_an_admin_opens_or_saves_settings(): void
    {
        foreach ([User::factory()->manager()->create(), User::factory()->create()] as $person) {
            $this->actingAs($person)->get(route('admin.settings.page', 'security'))->assertForbidden();
            Livewire::actingAs($person)->test(SiteSettings::class, ['page' => 'security'])->assertForbidden();
        }

        $this->actingAs(User::factory()->admin()->create())->get(route('admin.settings.page', 'nope'))->assertNotFound();
    }

    public function test_the_page_and_its_fields_cannot_be_forged(): void
    {
        Livewire::actingAs(User::factory()->admin()->create())->test(SiteSettings::class, ['page' => 'location'])
            ->set('values.site_name', 'Forged')->set('values.timezone', 'Asia/Tokyo')->call('save')->assertHasNoErrors();

        $this->assertSame('Asia/Tokyo', Settings::get('timezone'));
        $this->assertSame(Settings::DEFAULTS['site_name'], Settings::get('site_name'));

        $this->expectExceptionMessage('Cannot update locked property');
        Livewire::test(SiteSettings::class, ['page' => 'location'])->set('page', 'security');
    }

    public function test_values_keep_their_type_and_each_change_is_logged_once(): void
    {
        $this->actingAs(User::factory()->admin()->create(['timezone' => 'Europe/Paris']));

        Livewire::test(SiteSettings::class, ['page' => 'maintenance'])
            ->set('values.maintenance_mode', true)->set('values.maintenance_message', '  Back at noon ')
            ->set('values.maintenance_announce_at', '2027-07-01T12:00')->call('save')->assertHasNoErrors()
            ->call('save');
        Livewire::test(SiteSettings::class, ['page' => 'front-page'])
            ->assertSet('values.front_items_guest', ['summary', 'courses', ''])
            ->set('values.front_items_guest', ['search', '', 'search'])->set('values.front_courses_per_page', '24')
            ->call('save')->assertHasNoErrors();

        $this->assertTrue(Settings::get('maintenance_mode'));
        $this->assertSame('Back at noon', Settings::get('maintenance_message'));
        $this->assertSame('2027-07-01T10:00:00+00:00', Settings::get('maintenance_announce_at'));
        $this->assertSame(['search'], Settings::get('front_items_guest'));
        $this->assertSame(24, Settings::get('front_courses_per_page'));
        $this->assertSame(5, AuditEvent::where('name', 'settings.changed')->count());
    }

    public function test_bad_values_are_refused(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        Livewire::test(SiteSettings::class, ['page' => 'theme'])
            ->set('values.brand_colour', '#ffd400')->call('save')->assertHasErrors('values.brand_colour')
            ->set('values.brand_colour', 'red;}')->call('save')->assertHasErrors('values.brand_colour')
            ->set('values.brand_colour', '#7a1f5c')->call('save')->assertHasNoErrors();
        Livewire::test(SiteSettings::class, ['page' => 'front-page'])
            ->set('values.front_items_guest', ['passwords'])->set('values.front_category_depth', 9)
            ->call('save')->assertHasErrors(['values.front_items_guest.0', 'values.front_category_depth']);
        Livewire::test(SiteSettings::class, ['page' => 'security'])
            ->set('values.password_min_length', 4)->set('values.session_timeout_minutes', '')
            ->call('save')->assertHasErrors(['values.password_min_length', 'values.session_timeout_minutes']);

        $this->assertSame('#7a1f5c', Settings::get('brand_colour'));
    }

    public function test_a_list_takes_only_what_it_offers(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        foreach (['location' => ['default_country' => 'ZZ', 'timezone' => 'Mars/Base'], 'course-defaults' => ['course_default_category' => '999'],
            'sign-in' => ['two_factor_policy' => 'never'], 'navigation' => ['default_home' => 'admin']] as $page => $bad) {
            foreach ($bad as $key => $value) {
                Livewire::test(SiteSettings::class, ['page' => $page])->set("values.{$key}", $value)->call('save')->assertHasErrors("values.{$key}");
                $this->assertSame(Settings::DEFAULTS[$key], Settings::get($key));
            }
        }

        Livewire::test(SiteSettings::class, ['page' => 'location'])->set('values.default_country', 'PH')->call('save')->assertHasNoErrors()
            ->set('values.default_country', '')->call('save')->assertHasNoErrors();
        $this->assertNull(Settings::get('default_country'));
    }

    public function test_the_custom_menu_takes_only_web_addresses_and_pages_of_this_site(): void
    {
        $page = Livewire::actingAs(User::factory()->admin()->create())->test(SiteSettings::class, ['page' => 'navigation'])
            ->call('addLink')->call('addLink')->call('save')
            ->assertHasErrors(['values.custom_menu.0.label', 'values.custom_menu.0.url']);

        foreach (['javascript:alert(1)', '//evil.example', '/\\evil.example', 'ftp://x.example', 'https:// x'] as $bad) {
            $page->set('values.custom_menu.0', ['label' => 'Bad', 'url' => $bad, 'new_tab' => false])
                ->call('save')->assertHasErrors('values.custom_menu.0.url');
        }

        $page->set('values.custom_menu.0', ['label' => 'Library', 'url' => 'https://library.example/a?b=1', 'new_tab' => true])
            ->set('values.custom_menu.1', ['label' => 'Courses', 'url' => '/courses', 'new_tab' => false])
            ->call('moveLink', 0, 1)->call('save')->assertHasNoErrors();
        $this->assertSame([
            ['label' => 'Courses', 'url' => '/courses', 'new_tab' => false],
            ['label' => 'Library', 'url' => 'https://library.example/a?b=1', 'new_tab' => true],
        ], Settings::get('custom_menu'));

        $page->call('removeLink', 0)->call('save');
        $this->assertSame(['Library'], array_column(Settings::get('custom_menu'), 'label'));
    }

    public function test_logos_are_stored_shown_to_visitors_replaced_and_removed(): void
    {
        Storage::fake('local');
        $admin = User::factory()->admin()->create();
        $this->assertNull(SiteImages::url('logo'));
        $this->get('/site-images/logo')->assertNotFound();

        $page = Livewire::actingAs($admin)->test(SiteSettings::class, ['page' => 'logos'])
            ->set('images.logo', UploadedFile::fake()->create('logo.svg', 5, 'image/svg+xml'))->call('save')->assertHasErrors('images.logo')
            ->set('images.logo', UploadedFile::fake()->image('logo.png')->size(2000))->call('save')->assertHasErrors('images.logo')
            ->set('images.logo', UploadedFile::fake()->image('logo.png'))->call('save')->assertHasNoErrors();
        $first = Settings::get('logo');
        Storage::disk('local')->assertExists($first);

        auth()->logout();
        $this->get(SiteImages::url('logo'))->assertOk()
            ->assertHeader('Content-Type', 'image/png')->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->get('/site-images/site_name')->assertNotFound();

        $this->actingAs($admin);
        $page->set('images.logo', UploadedFile::fake()->image('new.jpg'))->call('save')->assertHasNoErrors();
        Storage::disk('local')->assertMissing($first)->assertExists(Settings::get('logo'));

        $page->call('removeImage', 'logo');
        $this->assertNull(Settings::get('logo'));
        $this->assertSame([], Storage::disk('local')->files('site'));
    }
}
