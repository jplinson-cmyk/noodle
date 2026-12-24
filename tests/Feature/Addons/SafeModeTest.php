<?php

namespace Tests\Feature\Addons;

use App\Addons\Addons;
use App\Models\User;
use App\Settings\SecurityChecks;
use App\Settings\Settings;
use Illuminate\Contracts\Process\ProcessResult;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Process;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Whatever is wrong with a plugin, the site stays up. */
class SafeModeTest extends TestCase
{
    use MakesAddons, RefreshDatabase;

    private function pageSays(string $text): void
    {
        $this->actingAs(User::factory()->admin()->create())->get(route('admin.addons'))->assertOk()->assertSee($text);
    }

    private function check(): array
    {
        return collect(SecurityChecks::all())->firstWhere('key', 'addons');
    }

    public function test_a_site_without_add_ons_does_nothing_for_them(): void
    {
        $this->assertSame([], $this->start());
        $this->assertSame([], Addons::folders());
        $this->assertDirectoryDoesNotExist("{$this->temp}/addons");
        $this->assertSame('ok', $this->check()['status']);
        $this->pageSays('No plugin is installed.');
    }

    #[DataProvider('broken')]
    public function test_a_plugin_that_breaks_is_switched_off_and_the_others_work(string $file, string $content, string $reason): void
    {
        $this->place($good = $this->id(), $this->plugin($good), on: true);
        $files = $this->plugin($id = $this->id());
        $this->place($id, [...$files, $file => str_replace('{space}', 'Addons\\'.ucfirst($id), $content)], on: true);

        $this->assertCount(1, $this->start());
        $this->get("/addons/{$good}/mine")->assertRedirect(route('login'));

        $state = Addons::state();
        $this->assertTrue($state[$good]['on']);
        $this->assertFalse($state[$id]['on']);
        $this->assertSame('1.0.0', $state[$id]['version']);
        $this->assertStringContainsString($reason, $state[$id]['failed']);
        $this->assertSame('warning', $this->check()['status']);
        $this->assertStringContainsString("Sample {$id}: It was switched off because of an error", $this->check()['detail']);
        $this->pageSays('It was switched off because of an error: ');
        $this->assertCount(1, $this->start()); // and it is not tried again
    }

    /** @return array<string, array{string, string, string}> */
    public static function broken(): array
    {
        return [
            'it throws' => ['register.php', '<?php throw new RuntimeException("The sample broke.");', 'The sample broke.'],
            'it throws bytes that are no text' => ['register.php', '<?php throw new RuntimeException("Broke \xff here.");', 'Broke'],
            'it is no php' => ['register.php', '<?php return [ this is wrong', 'syntax error'],
            'it returns nothing' => ['register.php', '<?php ', 'must be of type array'],
            'a class that breaks' => ['src/Kind.php', '<?php namespace {space}; class Kind extends \\App\\Nothing {}', 'App\\Nothing'],
            'a routes file that breaks' => ['routes.php', '<?php nothing();', 'undefined function'],
        ];
    }

    /** The start of a real request in a program of its own, because exit() would end the tests too. */
    private function startElsewhere(): ProcessResult
    {
        return Process::path(base_path())->run([PHP_BINARY, '-r', <<<'PHP'
            require 'vendor/autoload.php';
            $app = require 'bootstrap/app.php';
            $app->instance('request', Illuminate\Http\Request::create('/'));
            $app->beforeBootstrapping(Illuminate\Foundation\Bootstrap\BootProviders::class, fn () => config([
                'addons.on' => true, 'addons.folder' => $argv[1].'/addons', 'addons.official' => $argv[1].'/official.json', 'logging.default' => 'null',
            ]));
            $app->make(Illuminate\Contracts\Http\Kernel::class)->bootstrap();
            echo 'started with '.count(App\Addons\Addons::folders());
            PHP, '--', $this->temp]);
    }

    public function test_a_plugin_that_ends_the_program_is_switched_off(): void
    {
        foreach ([
            '<?php exit;' => 'It stopped the program while it was loading.',
            // PHP cannot catch this one.
            '<?php function twice() {} eval("function twice() {}");' => 'Cannot redeclare',
        ] as $register => $reason) {
            $this->place($good = $this->id(), $this->plugin($good), on: true);
            $this->place($id = $this->id(), [...$this->plugin($id), 'register.php' => $register], on: true);

            $this->assertStringNotContainsString('started', $this->startElsewhere()->output());
            $state = Addons::state();
            $this->assertFalse($state[$id]['on']);
            $this->assertStringContainsString($reason, $state[$id]['failed']);
            $this->assertTrue($state[$good]['on']);

            $this->assertStringContainsString('started with 1', $this->startElsewhere()->output());
            Addons::save($good, null);
        }
    }

    public function test_the_pages_to_repair_the_site_load_no_plugin(): void
    {
        $this->place($id = $this->id(), [...$this->plugin($id), 'register.php' => '<?php throw new RuntimeException("no");'], on: true);

        foreach (['/admin/addons', '/admin/addons?do=off&addon='.$id, "/admin/addons/{$id}/off", '/login', '/logout', '/two-factor-challenge', '/user/confirm-password', '/up'] as $address) {
            $this->assertSame([], $this->start($address));
            $this->assertTrue(Addons::state()[$id]['on'], $address);
        }

        $this->start('/admin');
        $this->assertFalse(Addons::state()[$id]['on']);
    }

    public function test_addons_false_loads_no_plugin_and_no_theme(): void
    {
        $this->place($id = $this->id(), $this->plugin($id), on: true);
        $this->place('calm', $this->theme('calm'));
        Settings::set('theme', 'calm');
        $this->assertCount(1, $this->start());
        $this->get('/login')->assertSee('#f7f9fb');

        config(['addons.on' => false]);
        $this->assertSame([], $this->start());
        $this->assertSame([], Addons::folders());
        $this->get('/login')->assertOk()->assertDontSee('#f7f9fb');
        $this->assertTrue(Addons::state()[$id]['on']);
        $this->pageSays('ADDONS=false');
    }

    public function test_a_list_that_cannot_be_read_starts_the_site_without_plugins(): void
    {
        $this->place($id = $this->id(), $files = $this->plugin($id), on: true);
        $this->publish($id, $files);

        foreach (['', '{"half', '"text"'] as $content) {
            File::put("{$this->temp}/addons/state.json", $content);
            $this->assertNull(Addons::state());
            $this->assertSame([], $this->start());
            $this->assertSame('warning', $this->check()['status']);
            $this->pageSays('The list of plugins could not be read');
            $this->assertSame($content, File::get("{$this->temp}/addons/state.json")); // reading changes nothing
        }

        $this->post(route('admin.addons.change', [$id, 'on']), ['password' => 'password'])->assertSessionHasNoErrors();
        $this->assertTrue(Addons::state()[$id]['on']);
    }

    public function test_strange_things_in_the_list_are_left_out(): void
    {
        File::ensureDirectoryExists("{$this->temp}/addons");
        File::put("{$this->temp}/addons/state.json", '{"../evil":{"on":true,"version":"1.0.0"},"calm":"on","blue":{"on":"yes","version":"1.0.0"},"red":{"on":true},"7":{"on":true,"version":"1.0.0"}}');

        $this->assertSame([], Addons::state());
        $this->assertSame([], $this->start());
    }

    public function test_a_folder_deleted_by_hand_does_no_harm(): void
    {
        $this->place($id = $this->id(), $this->plugin($id), on: true);
        File::deleteDirectory("{$this->temp}/addons/{$id}");

        $this->assertSame([], $this->start());
        $this->assertTrue(Addons::state()[$id]['on']); // it comes back with its folder
        $this->assertStringContainsString('Its files are gone', $this->check()['detail']);
        $this->pageSays('Its files are gone from the add-ons folder.');

        $this->post(route('admin.addons.change', [$id, 'on']), ['password' => 'password'])->assertSessionHasErrors('addon');
        $this->post(route('admin.addons.change', [$id, 'remove']), ['password' => 'password', 'data' => '1', 'confirm' => $id])->assertSessionHasErrors('addon');
        $this->post(route('admin.addons.change', [$id, 'remove']), ['password' => 'password'])->assertSessionHasNoErrors();
        $this->assertSame([], Addons::state());
    }

    public function test_files_replaced_by_hand_and_an_older_noodle_keep_a_plugin_out(): void
    {
        $this->place($id = $this->id(), $files = $this->plugin($id), on: true);
        $this->publish($id, $files);
        $this->assertSame('ok', $this->check()['status']);

        File::append("{$this->temp}/addons/{$id}/src/Kind.php", ' ');
        $this->assertStringContainsString('not the published ones any more', $this->check()['detail']);

        $this->place($id, $this->plugin($id, '1.1.0'));
        $this->assertSame([], $this->start());
        $this->pageSays('its files were replaced by hand');

        $this->place($id, $this->plugin($id, manifest: ['needs' => '99.0.0']));
        $this->assertSame([], $this->start());
        $this->pageSays('it needs Noodle 99.0.0');
        $this->assertTrue(Addons::state()[$id]['on']);

        File::put("{$this->temp}/addons/{$id}/noodle.json", '{"version":"1.0.0"}');
        $this->assertSame([], $this->start());
        $this->assertFalse(Addons::state()[$id]['on']);
        $this->pageSays('its file noodle.json is missing or not right');
    }
}
