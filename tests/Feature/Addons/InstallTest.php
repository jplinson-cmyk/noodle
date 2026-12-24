<?php

namespace Tests\Feature\Addons;

use App\Addons\Addons;
use App\Enums\CourseRole;
use App\Models\AuditEvent;
use App\Models\Course;
use App\Models\DashboardBlock;
use App\Models\User;
use App\Settings\Settings;
use Database\Factories\ActivityFactory;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

class InstallTest extends TestCase
{
    use MakesAddons, RefreshDatabase;

    private function admin(): User
    {
        $this->actingAs($admin = User::factory()->admin()->create());

        return $admin;
    }

    private function install(string $zip, string $password = 'password'): TestResponse
    {
        return $this->from(route('admin.addons'))->post(route('admin.addons.install'), [
            'file' => new UploadedFile($zip, basename($zip), test: true), 'password' => $password,
        ]);
    }

    private function change(string $id, string $do, array $data = []): TestResponse
    {
        return $this->from(route('admin.addons'))->post(route('admin.addons.change', [$id, $do]), ['password' => 'password', ...$data]);
    }

    /** Nothing of it is left anywhere. */
    private function assertNothingInstalled(string $id): void
    {
        $this->assertSame([], Addons::state());
        $this->assertDirectoryDoesNotExist("{$this->temp}/addons/{$id}");
        $this->assertFalse(Schema::hasTable("{$id}_items"));
        $this->assertSame(0, DB::table('migrations')->whereLike('migration', "%{$id}%")->count());
        $this->assertSame([], Storage::disk('local')->allFiles('addon-uploads'));
        $this->assertSame(0, AuditEvent::whereLike('name', 'addon.%')->count());
    }

    public function test_a_published_plugin_is_installed_and_works(): void
    {
        $this->admin();
        $zip = $this->publish($id = $this->id(), $this->plugin($id));
        $this->get(route('admin.addons'))->assertOk()->assertSee(['No plugin is installed.', config('addons.downloads')]);

        $this->install($zip)->assertRedirect(route('admin.addons'))->assertSessionHas('status', "Sample {$id} is installed and on.");

        $this->assertSame([$id => ['on' => true, 'version' => '1.0.0', 'failed' => null]], Addons::state());
        $this->assertTrue(Schema::hasTable("{$id}_items"));
        $this->assertFileExists("{$this->temp}/addons/{$id}/src/Kind.php");
        $this->assertSame([], Storage::disk('local')->allFiles('addon-uploads'));
        $this->assertSame(['id' => $id, 'version' => '1.0.0'], AuditEvent::where('name', 'addon.installed')->sole()->data);
        $this->assertNotNull(Cache::get('illuminate:queue:restart'));
        $this->get(route('admin.addons'))->assertSee(["Sample {$id}", 'Does something small.', 'Version 1.0.0', 'Turn off'])->assertDontSee('No plugin is installed.');

        $this->assertCount(1, $this->start());
        $this->get("/addons/{$id}/mine")->assertOk()->assertSee('Hello from the sample');
        $this->assertSame(["{$this->temp}/addons/{$id}"], Addons::folders());
        auth()->logout();
        $this->get("/addons/{$id}/mine")->assertRedirect(route('login'));
    }

    public function test_a_plugin_that_was_not_published_or_was_changed_is_refused(): void
    {
        $this->admin();
        $files = $this->plugin($id = $this->id());
        $this->followingRedirects()->install($this->zip($files, $id))->assertSee('This is not a plugin published with Noodle.');

        $this->publish($id, $files);
        $this->install($this->zip([...$files, 'src/Kind.php' => $files['src/Kind.php'].' '], $id))->assertSessionHasErrors('addon');
        // The same files under a number that was never published.
        $this->install($this->zip($this->plugin($id, '1.0.1'), $id))->assertSessionHasErrors('addon');
        $this->assertNothingInstalled($id);
    }

    public function test_a_wrong_password_changes_nothing(): void
    {
        $this->admin();
        $zip = $this->publish($id = $this->id(), $this->plugin($id));

        $this->install($zip, 'wrong')->assertSessionHasErrors('password');
        $this->install($zip, '')->assertSessionHasErrors('password');
        $this->assertNothingInstalled($id);

        $this->install($zip)->assertSessionHasNoErrors();
        foreach (['off', 'remove', 'on'] as $do) {
            $this->change($id, $do, ['password' => 'wrong'])->assertSessionHasErrors('password');
        }
        $this->assertTrue(Addons::state()[$id]['on']);
        $this->assertFileExists("{$this->temp}/addons/{$id}/register.php");
    }

    public function test_only_an_administrator_gets_in(): void
    {
        $course = Course::factory()->create();
        $zip = $this->publish($id = $this->id(), $this->plugin($id));
        $try = fn (): array => [$this->get(route('admin.addons')), $this->install($zip), $this->change($id, 'on'), $this->change($id, 'off'), $this->change($id, 'remove')];

        foreach ($try() as $response) {
            $response->assertRedirect(route('login'));
        }

        foreach ([
            User::factory()->manager()->create(),
            User::factory()->enrolledIn($course, CourseRole::Teacher)->create(),
            User::factory()->enrolledIn($course)->create(),
        ] as $person) {
            $this->actingAs($person);

            foreach ($try() as $response) {
                $response->assertForbidden();
            }
        }

        $this->assertNothingInstalled($id);
    }

    public function test_a_file_that_is_no_add_on_is_refused_in_plain_words(): void
    {
        $this->admin();
        File::put($path = "{$this->temp}/notes.zip", 'hello');

        $this->install($path)->assertSessionHasErrors(['addon' => 'This file cannot be opened as a zip file. Choose the zip you downloaded, without unpacking it.']);
        $this->post(route('admin.addons.install'), ['password' => 'password'])->assertSessionHasErrors(['file' => 'Choose the zip file first.']);
        $this->post(route('admin.addons.install'), ['password' => 'password', 'file' => 'text'])->assertSessionHasErrors('file');
        $this->change('nothere', 'on')->assertNotFound();
    }

    public function test_an_update_keeps_the_data_and_an_older_version_is_refused(): void
    {
        $this->admin();
        $id = $this->id();
        $old = $this->publish($id, $this->plugin($id));
        $new = $this->publish($id, $this->plugin($id, '1.2.0', files: ["migrations/2026_12_05_000000_{$id}_create_more.php" => $this->migration("{$id}_more")]));
        $this->install($old)->assertSessionHasNoErrors();
        DB::table("{$id}_items")->insert(['activity_id' => ActivityFactory::bare($id)]);

        $this->install($new)->assertSessionHas('status', "Sample {$id} is now version 1.2.0.");
        $this->assertSame('1.2.0', Addons::state()[$id]['version']);
        $this->assertSame(1, DB::table("{$id}_items")->count());
        $this->assertTrue(Schema::hasTable("{$id}_more"));
        $this->assertSame([], Storage::disk('local')->directories('addon-uploads'));
        $this->assertSame(1, AuditEvent::where('name', 'addon.updated')->count());

        $this->install($old)->assertSessionHasErrors('addon');
        $this->assertStringContainsString('the newer version 1.2.0 is already here', session('errors')->first('addon'));
        $this->assertSame('1.2.0', Addons::state()[$id]['version']);

        // The same version again repairs what somebody broke.
        File::delete("{$this->temp}/addons/{$id}/routes.php");
        $this->install($new)->assertSessionHasNoErrors();
        $this->assertFileExists("{$this->temp}/addons/{$id}/routes.php");
    }

    public function test_an_add_on_for_a_newer_noodle_is_refused(): void
    {
        config(['app.version' => '1.1.0']);
        $this->admin();

        foreach ([[$id = $this->id(), $this->plugin($id, manifest: ['needs' => '1.10.0'])], ['calm', [...$this->theme('calm'), 'noodle.json' => str_replace('"needs":"1.0.0"', '"needs":"2.0.0"', $this->theme('calm')['noodle.json'])]]] as [$name, $files]) {
            $this->install($this->publish($name, $files))->assertSessionHasErrors('addon');
            $this->assertStringContainsString('Update Noodle first', session('errors')->first('addon'));
            $this->assertNothingInstalled($name);
        }
    }

    public function test_a_migration_that_fails_leaves_nothing_behind(): void
    {
        $this->admin();
        $id = $this->id();
        $bad = ["migrations/2026_12_05_000000_{$id}_create_more.php" => $this->migration("{$id}_more", 'throw new RuntimeException("no");')];

        $this->install($this->publish($id, $this->plugin($id, files: $bad)))->assertSessionHasErrors('addon');
        $this->assertStringContainsString('nothing was changed', session('errors')->first('addon'));
        $this->assertFalse(Schema::hasTable("{$id}_more"));
        $this->assertNothingInstalled($id);

        // The same in an update: the old version stays as it was.
        $this->install($this->publish($id, $this->plugin($id, '1.1.0')))->assertSessionHasNoErrors();
        $this->install($this->publish($id, $this->plugin($id, '1.2.0', files: $bad)))->assertSessionHasErrors('addon');
        $this->assertSame([$id => ['on' => true, 'version' => '1.1.0', 'failed' => null]], Addons::state());
        $this->assertFalse(Schema::hasTable("{$id}_more"));
        $this->assertTrue(Schema::hasTable("{$id}_items"));
        $this->assertFileDoesNotExist("{$this->temp}/addons/{$id}/".array_key_first($bad));
        $this->assertCount(1, $this->start());
    }

    public function test_a_plugin_that_breaks_or_uses_other_names_is_not_installed(): void
    {
        $this->admin();
        // Its id is a word of the core. Only here, because the id decides its other names too.
        $this->install($this->publish('quiz', $this->plugin('quiz')))->assertSessionHasErrors('addon');
        $this->assertSame([], Addons::state());
        $this->assertFalse(Schema::hasTable('quiz_items'));

        foreach ([
            fn (string $id) => ['register.php' => '<?php throw new RuntimeException("no");'],
            fn (string $id) => ['register.php' => '<?php return [ this is no php'],
            fn (string $id) => ['register.php' => '<?php return 5;'],
            fn (string $id) => ['src/Kind.php' => null],
            fn (string $id) => ['routes.php' => null],
            fn (string $id) => ['views/settings.blade.php' => null],
            fn (string $id) => ['src/Livewire/Mine.php' => null, 'routes.php' => str_replace('Livewire\\Mine', 'Kind', $this->plugin($id)['routes.php'])],
            fn (string $id) => ["migrations/2026_12_05_000000_{$id}_create_more.php" => $this->migration('sneaky')],
            fn (string $id) => ['register.php' => "<?php return ['notification_types' => [['key' => 'grade.released']]];"],
            fn (string $id) => ['register.php' => "<?php return ['user_menu' => [['label' => 'x', 'route' => 'dashboard']]];"],
            fn (string $id) => ['register.php' => "<?php return ['content_tables' => ['{$id}_missing' => ['activities', 'activity_id', 'x']]];"],
        ] as $n => $files) {
            $this->install($this->publish($id = $this->id(), $this->plugin($id, files: $files($id))))->assertSessionHasErrors('addon');
            $this->assertStringContainsString('nothing was changed', session('errors')->first('addon'), "Case {$n}");
            $this->assertNothingInstalled($id);
        }

        $this->assertFalse(Schema::hasTable('sneaky'));
    }

    public function test_only_one_person_at_a_time_can_change_something(): void
    {
        $this->admin();
        $zip = $this->publish($id = $this->id(), $this->plugin($id));
        $other = Cache::lock('addons', 300);
        $this->assertTrue($other->get());

        $this->install($zip)->assertSessionHasErrors('addon');
        $this->assertStringContainsString('Somebody else is changing', session('errors')->first('addon'));
        $this->assertNothingInstalled($id);

        $other->release();
        $this->install($zip)->assertSessionHasNoErrors();
        $this->change($id, 'off')->assertSessionHasNoErrors(); // the lock was given back
    }

    public function test_turning_off_keeps_the_data_and_says_what_it_does_first(): void
    {
        $this->admin();
        $this->install($this->publish($id = $this->id(), $this->plugin($id)));
        ActivityFactory::bare($id);
        ActivityFactory::bare("{$id}x"); // of another plugin

        $this->get(route('admin.addons', ['do' => 'off', 'addon' => $id]))->assertOk()->assertSee(["Turn off Sample {$id}", '1 activity in a course cannot be opened']);
        $this->change($id, 'off')->assertRedirect(route('admin.addons'))->assertSessionHas('status', "Sample {$id} is off.");
        $this->assertFalse(Addons::state()[$id]['on']);
        $this->assertTrue(Schema::hasTable("{$id}_items"));
        $this->assertSame([], $this->start());

        $this->change($id, 'on')->assertSessionHas('status', "Sample {$id} is on.");
        $this->assertCount(1, $this->start());
        $this->assertSame(['addon.installed', 'addon.turned_off', 'addon.turned_on'], AuditEvent::whereLike('name', 'addon.%')->orderBy('id')->pluck('name')->all());
    }

    public function test_removing_keeps_the_data_unless_the_id_is_typed(): void
    {
        $this->admin();
        $zip = $this->publish($id = $this->id(), $this->plugin($id));
        $this->install($zip);
        DB::table("{$id}_items")->insert(['activity_id' => $mine = ActivityFactory::bare($id)]);
        $others = ActivityFactory::bare("{$id}x");
        DashboardBlock::create(['user_id' => auth()->id(), 'type' => $id, 'region' => 'main', 'position' => 0]);
        DashboardBlock::create(['user_id' => auth()->id(), 'type' => 'courses', 'region' => 'main', 'position' => 1]);
        config(['app.backup_folder' => null]);
        $this->get(route('admin.addons', ['do' => 'remove', 'addon' => $id]))->assertSee(['There is no backup of the whole site.', "type {$id} here"]);

        $this->change($id, 'remove', ['data' => '1'])->assertSessionHasErrors('confirm');
        $this->change($id, 'remove', ['data' => '1', 'confirm' => 'yes'])->assertSessionHasErrors('confirm');
        $this->assertCount(1, Addons::state());

        $this->change($id, 'remove')->assertSessionHas('status', "Sample {$id} is removed.");
        $this->assertSame([], Addons::state());
        $this->assertDirectoryDoesNotExist("{$this->temp}/addons/{$id}");
        $this->assertSame(1, DB::table("{$id}_items")->count());
        $this->assertNotSoftDeleted('activities', ['id' => $mine]);

        $this->install($zip)->assertSessionHasNoErrors();
        $this->change($id, 'remove', ['data' => '1', 'confirm' => $id])->assertSessionHasNoErrors();
        $this->assertFalse(Schema::hasTable("{$id}_items"));
        $this->assertSoftDeleted('activities', ['id' => $mine]);
        $this->assertNotSoftDeleted('activities', ['id' => $others]);
        $this->assertSame(['courses'], DashboardBlock::pluck('type')->all());
        $this->assertSame(0, DB::table('migrations')->whereLike('migration', "%{$id}%")->count());
        $this->assertGreaterThan(20, DB::table('migrations')->count());
        $this->assertSame(['id' => $id, 'version' => '1.0.0'], AuditEvent::where('name', 'addon.removed_with_data')->sole()->data);
        $this->assertSame(1, AuditEvent::where('name', 'activity.deleted')->count());
    }

    public function test_data_that_cannot_be_removed_leaves_everything_as_it_was(): void
    {
        $this->admin();
        $files = $this->plugin($id = $this->id());
        $name = "migrations/2026_12_01_000000_{$id}_create_tables.php";
        $files[$name] = str_replace('Schema::dropIfExists', 'throw new RuntimeException("no"); Schema::dropIfExists', $files[$name]);
        $this->install($this->publish($id, $files));
        $activity = ActivityFactory::bare($id);

        $this->change($id, 'remove', ['data' => '1', 'confirm' => $id])->assertSessionHasErrors('addon');
        $this->assertTrue(Addons::state()[$id]['on']);
        $this->assertNotSoftDeleted('activities', ['id' => $activity]);
        $this->assertTrue(Schema::hasTable("{$id}_items"));

        // Files somebody changed never run.
        File::append("{$this->temp}/addons/{$id}/{$name}", ' ');
        $this->change($id, 'remove', ['data' => '1', 'confirm' => $id])->assertSessionHasErrors('addon');
        $this->assertStringContainsString('not the published ones', session('errors')->first('addon'));
    }

    public function test_a_plugin_unpacked_by_hand_is_checked_when_it_is_turned_on(): void
    {
        $this->admin();
        $files = $this->plugin($id = $this->id());
        $this->place($id, [...$files, 'src/Extra.php' => '<?php']);
        $this->publish($id, $files);
        $this->get(route('admin.addons'))->assertSee(["Sample {$id}", 'Turn on']);
        $this->assertSame([], $this->start());

        $this->change($id, 'on')->assertSessionHasErrors('addon');
        $this->assertSame([], Addons::state());

        File::delete("{$this->temp}/addons/{$id}/src/Extra.php");
        $this->change($id, 'on')->assertSessionHasNoErrors();
        $this->assertTrue(Schema::hasTable("{$id}_items"));
        $this->assertCount(1, $this->start());
    }

    public function test_a_theme_of_anybody_is_installed_used_and_removed(): void
    {
        $this->admin();
        $this->install($this->zip([...$this->theme('calm'), 'evil.php' => '<?php evil();'], 'calm'))
            ->assertSessionHas('status', 'Look calm is installed. Choose "Use this theme" to give the site its look.');
        $this->assertSame(["{$this->temp}/addons/calm/noodle.json"], File::glob("{$this->temp}/addons/calm/*"));
        $this->assertFileDoesNotExist("{$this->temp}/addons/state.json");
        $this->assertNull(Settings::get('theme'));

        $this->change('calm', 'on')->assertSessionHas('status', 'The site now uses Look calm.');
        $this->assertSame('calm', Settings::get('theme'));
        $this->get(route('admin.addons'))->assertSee(['In use', 'Stop using']);
        $this->change('calm', 'off')->assertSessionHas('status', 'The site has the look of Noodle again.');
        $this->assertNull(Settings::get('theme'));

        $this->change('calm', 'on');
        $this->change('calm', 'remove')->assertSessionHasNoErrors();
        $this->assertNull(Settings::get('theme'));
        $this->assertDirectoryDoesNotExist("{$this->temp}/addons/calm");

        $grey = ['choices' => ['topbar' => 'plain']];
        $this->install($this->zip($this->theme('calm', theme: $grey), 'calm'))->assertSessionHasErrors('addon');
        $this->assertDirectoryDoesNotExist("{$this->temp}/addons/calm");
    }

    public function test_a_theme_cannot_take_the_place_of_a_plugin_or_the_other_way_round(): void
    {
        $this->admin();
        $this->install($this->publish($id = $this->id(), $this->plugin($id)));
        $this->install($this->zip($this->theme($id, '9.0.0'), $id))->assertSessionHasErrors(['addon' => "A plugin with the name \"{$id}\" is already here. Remove it first."]);
        $this->assertFileExists("{$this->temp}/addons/{$id}/register.php");

        $this->install($this->zip($this->theme($other = $this->id()), $other))->assertSessionHasNoErrors();
        $this->install($this->publish($other, $this->plugin($other, '9.0.0')))->assertSessionHasErrors(['addon' => "A theme with the name \"{$other}\" is already here. Remove it first."]);
    }

    public function test_the_add_ons_folder_cannot_be_opened_from_the_web(): void
    {
        $this->admin();
        $this->install($this->publish($id = $this->id(), $this->plugin($id)));
        $this->start();

        foreach (['state.json', "{$id}/noodle.json", "{$id}/register.php", "{$id}/src/Kind.php", "{$id}/views/settings.blade.php", $id, ''] as $file) {
            $this->get("/addons/{$file}")->assertNotFound();
        }

        $real = (require base_path('config/addons.php'))['folder'];
        $this->assertStringStartsNotWith(public_path(), $real);
        $this->assertSame(base_path('addons'), $real);
        $this->assertFalse(Route::has('admin.addons.files'));
    }
}
