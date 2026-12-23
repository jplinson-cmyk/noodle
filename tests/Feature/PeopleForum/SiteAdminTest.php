<?php

namespace Tests\Feature\PeopleForum;

use App\Enums\CourseRole;
use App\Livewire\Admin\AuditLog;
use App\Livewire\Admin\CategoryManager;
use App\Livewire\Admin\Courses\CategoryForm;
use App\Livewire\Admin\SiteSettings;
use App\Models\AuditEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\User;
use App\Notifications\People\Invitation;
use App\People\CreateAdministrator;
use App\Settings\Settings;
use App\Settings\SettingsRegistry;
use App\Support\Navigation;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Livewire\Livewire;
use Tests\TestCase;

class SiteAdminTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_the_right_roles_open_each_admin_page(): void
    {
        $course = Course::factory()->create();
        $people = [
            'admin' => User::factory()->admin()->create(),
            'manager' => User::factory()->manager()->create(),
            'teacher' => User::factory()->enrolledIn($course, CourseRole::Teacher)->create(),
            'assistant' => User::factory()->enrolledIn($course, CourseRole::Assistant)->create(),
            'student' => User::factory()->enrolledIn($course)->create(),
            'other' => User::factory()->create(),
        ];
        $allowed = [
            'admin.categories' => [CategoryManager::class, ['admin', 'manager']],
            'admin.settings' => [SiteSettings::class, ['admin']],
            'admin.audit' => [AuditLog::class, ['admin']],
        ];

        foreach ($allowed as $route => [$component, $roles]) {
            auth()->logout();
            $this->get(route($route))->assertRedirect(route('login'));

            foreach ($people as $role => $person) {
                $status = in_array($role, $roles, true) ? 200 : 403;
                $this->actingAs($person)->get(route($route))->assertStatus($status);
                Livewire::actingAs($person)->test($component)->assertStatus($status);
            }
        }
    }

    public function test_the_admin_menu_follows_the_role(): void
    {
        $ours = fn (User $user) => array_values(array_intersect(
            array_column(Navigation::admin($user), 'label'),
            ['Browse list of users', 'Manage courses and categories', 'Site settings', 'Logs'],
        ));

        $this->assertEqualsCanonicalizing(['Browse list of users', 'Manage courses and categories', 'Site settings', 'Logs'], $ours(User::factory()->admin()->create()));
        $this->assertEqualsCanonicalizing(['Browse list of users', 'Manage courses and categories'], $ours(User::factory()->manager()->create()));
        $this->assertSame([], $ours(User::factory()->create()));
    }

    public function test_categories_are_added_renamed_ordered_and_nested(): void
    {
        $this->actingAs(User::factory()->manager()->create());

        Livewire::test(CategoryForm::class)->call('save')->assertHasErrors('name')
            ->set('name', 'Science')->call('save')->assertHasNoErrors();
        Livewire::test(CategoryForm::class)->set('name', 'Arts')->call('save');
        $science = Category::firstWhere('name', 'Science');
        $arts = Category::firstWhere('name', 'Arts');
        $topLevel = fn () => Category::whereNull('parent_id')->orderBy('position')->pluck('name')->all();

        Livewire::test(CategoryForm::class)->set('name', 'Biology')->set('parent', (string) $science->id)->call('save')->assertHasNoErrors();
        $page = Livewire::test(CategoryManager::class)->assertSeeInOrder(['Science', 'Biology', 'Arts']);

        $page->call('moveDown', $science->id);
        $this->assertSame(['Arts', 'Science'], $topLevel());
        $page->call('moveDown', $science->id);
        $this->assertSame(['Arts', 'Science'], $topLevel());
        $page->call('moveUp', $science->id);
        $this->assertSame(['Science', 'Arts'], $topLevel());

        Livewire::test(CategoryForm::class, ['category' => $arts])->set('name', 'Fine arts')->set('parent', (string) $science->id)
            ->call('save')->assertHasNoErrors();
        $this->assertSame('Fine arts', $arts->fresh()->name);
        $this->assertSame($science->id, $arts->fresh()->parent_id);
    }

    public function test_a_category_cannot_sit_inside_itself(): void
    {
        $top = Category::factory()->create(['parent_id' => null]);
        $middle = Category::factory()->create(['parent_id' => $top->id]);
        $bottom = Category::factory()->create(['parent_id' => $middle->id]);
        $this->actingAs(User::factory()->admin()->create());

        foreach ([$top->id, $bottom->id, 999] as $parent) {
            Livewire::test(CategoryForm::class, ['category' => $top])
                ->set('parent', (string) $parent)->call('save')->assertHasErrors('parent');
        }

        $this->assertNull($top->fresh()->parent_id);
    }

    public function test_only_an_empty_category_can_be_deleted(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $empty = Category::factory()->create();
        $parent = Category::factory()->create();
        Category::factory()->create(['parent_id' => $parent->id]);
        $used = Category::factory()->create();
        Course::factory()->for($used)->create()->delete();
        $delete = fn (Category $category) => Livewire::test(CategoryManager::class)->call('askDelete', $category->id)->call('deleteCategory');

        $delete($empty)->assertHasNoErrors();
        $delete($parent)->assertHasErrors('category');
        $delete($used)->assertHasErrors('category');

        $this->assertModelMissing($empty);
        $this->assertModelExists($parent);
        $this->assertModelExists($used);
    }

    public function test_settings_are_saved_and_each_change_is_recorded(): void
    {
        Livewire::actingAs(User::factory()->admin()->create())->test(SiteSettings::class)
            ->assertSet('values.site_name', Settings::DEFAULTS['site_name'])
            ->assertSet('values.max_upload_mb', min(Settings::DEFAULTS['max_upload_mb'], SettingsRegistry::serverLimitMb()))
            ->call('save')->assertHasNoErrors();
        AuditEvent::query()->delete();

        Livewire::test(SiteSettings::class)
            ->set('values.site_name', 'Oak School')->set('values.support_email', 'help@example.com')->set('values.max_upload_mb', '1')
            ->call('save')->assertHasNoErrors();

        $this->assertSame('Oak School', Settings::get('site_name'));
        $this->assertSame('help@example.com', Settings::get('support_email'));
        $this->assertSame(1, Settings::get('max_upload_mb'));
        $this->assertSame(3, AuditEvent::where('name', 'settings.changed')->count());

        Livewire::test(SiteSettings::class)->call('save')->assertHasNoErrors();
        $this->assertSame(3, AuditEvent::where('name', 'settings.changed')->count());
    }

    public function test_bad_settings_are_refused(): void
    {
        Livewire::actingAs(User::factory()->admin()->create())->test(SiteSettings::class)
            ->set('values.site_name', '')->set('values.support_email', 'nope')
            ->set('values.max_upload_mb', SettingsRegistry::serverLimitMb() + 1)
            ->call('save')->assertHasErrors(['values.site_name', 'values.support_email', 'values.max_upload_mb']);
        Livewire::test(SiteSettings::class, ['page' => 'location'])
            ->set('values.timezone', 'Mars/Base')->call('save')->assertHasErrors('values.timezone');

        $this->assertSame(Settings::DEFAULTS['site_name'], Settings::get('site_name'));
    }

    public function test_the_audit_log_filters_and_escapes(): void
    {
        $ann = User::factory()->create(['name' => 'Ann Actor']);
        $course = Course::factory()->create(['title' => 'Old course']);
        AuditEvent::factory()->create(['name' => 'grade.changed', 'user_id' => $ann->id, 'course_id' => $course->id, 'data' => ['note' => '<script>alert(1)</script>']]);
        AuditEvent::factory()->create(['name' => 'user.login', 'user_id' => null, 'course_id' => null, 'data' => ['released' => false]]);
        $course->delete();

        Livewire::actingAs(User::factory()->admin()->create())->test(AuditLog::class)
            ->assertSee(['Ann Actor', 'Old course', 'System'])
            ->assertDontSeeHtml('<script>alert(1)</script>')
            ->set('person', 'ann')->assertSee('Old course')->assertDontSee('Released')
            ->set('person', '')->set('event', 'user.login')->assertDontSee('Old course')->assertSee('Released');
    }

    public function test_the_first_administrator_comes_from_a_command(): void
    {
        Notification::fake();
        $this->app->make(Kernel::class)->registerCommand($this->app->make(CreateAdministrator::class));

        $this->artisan('noodle:admin', ['name' => 'First', 'email' => 'First@example.com'])
            ->expectsOutputToContain('/invitations/')->assertSuccessful();

        $user = User::where('email', 'first@example.com')->sole();
        $this->assertTrue($user->isAdmin());
        Notification::assertSentTo($user, Invitation::class);

        $this->artisan('noodle:admin', ['name' => 'Again', 'email' => 'first@example.com'])->assertFailed();
        $this->assertSame(1, User::count());
    }
}
