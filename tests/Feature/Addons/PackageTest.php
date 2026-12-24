<?php

namespace Tests\Feature\Addons;

use App\Addons\BadAddon;
use App\Addons\Package;
use Illuminate\Support\Facades\File;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;
use ZipArchive;

class PackageTest extends TestCase
{
    use MakesAddons;

    private function assertRefused(string $path, string $because): void
    {
        try {
            Package::open($path);
            $this->fail('It was accepted.');
        } catch (BadAddon $e) {
            $this->assertStringContainsString($because, $e->getMessage());
        }

        $this->assertDirectoryDoesNotExist("{$this->temp}/addons");
    }

    public function test_a_zip_and_its_folder_have_the_same_sum_whatever_the_order(): void
    {
        $files = $this->plugin('sample');
        $this->place('sample', $files);
        $folder = Package::open("{$this->temp}/addons/sample");
        $zip = Package::open($this->zip(array_reverse($files), 'sample'));

        $this->assertSame($folder->sum(), $zip->sum());
        $this->assertSame('sample', $zip->manifest['id']);
        $this->assertEqualsCanonicalizing(array_keys($files), array_keys($zip->files));

        // Worked out by hand, so that another reader of the contract gets the same number.
        $lines = array_map(fn (string $path) => hash('sha256', $files[$path]).'  '.$path."\n", array_keys($files));
        sort($lines);
        $this->assertSame(hash('sha256', implode('', $lines)), $zip->sum());
    }

    public function test_folders_named_in_the_zip_are_fine(): void
    {
        $zip = new ZipArchive;
        $zip->open($path = $this->zip($this->theme('calm'), 'calm'));
        $zip->addEmptyDir('calm');
        $zip->addEmptyDir('calm/pictures');
        $zip->close();

        $this->assertSame('Look calm', Package::open($path)->manifest['name']);
    }

    #[DataProvider('badNames')]
    public function test_a_name_that_could_leave_the_folder_is_refused(string $name): void
    {
        $files = array_combine(array_map(fn (string $path) => 'sample/'.$path, array_keys($this->plugin('sample'))), $this->plugin('sample'));

        $this->assertRefused($this->zip([...$files, $name => '<?php evil();']), 'does not belong in it');
    }

    /** @return array<string, array{string}> */
    public static function badNames(): array
    {
        return [
            'up at the start' => ['../evil.php'],
            'up in the middle' => ['sample/../../evil.php'],
            'up at the end' => ['sample/..'],
            'from the root' => ['/evil.php'],
            'back slashes' => ['sample\\..\\..\\evil.php'],
            'one back slash' => ['sample/a\\evil.php'],
            'a drive' => ['C:/evil.php'],
            'a drive with back slashes' => ['C:\\evil.php'],
            'a second stream of a file' => ['sample/a.php:evil'],
            'hidden' => ['sample/.htaccess'],
            'a dot at the end' => ['sample/evil.php.'],
            'a folder with a dot at the end' => ['sample/a./evil.php'],
            'not in a folder' => ['evil.php'],
            'a space' => ['sample/evil one.php'],
            'a line end' => ["sample/evil.php\n"],
            'two slashes' => ['sample//evil.php'],
            'too long' => ['sample/'.str_repeat('a', 150)],
        ];
    }

    public function test_a_link_is_refused(): void
    {
        $zip = new ZipArchive;
        $zip->open($path = $this->zip($this->plugin('sample'), 'sample'));
        $zip->addFromString('sample/src/link', '../../../.env');
        $zip->setExternalAttributesName('sample/src/link', ZipArchive::OPSYS_UNIX, 0120777 << 16);
        $zip->close();

        $this->assertRefused($path, 'does not belong in it: sample/src/link');
    }

    public function test_two_top_folders_are_refused(): void
    {
        $this->assertRefused($this->zip(['calm/noodle.json' => $this->theme('calm')['noodle.json'], 'other/noodle.json' => '{}']), 'more than one folder');
    }

    public function test_too_many_files_and_too_large_files_are_refused(): void
    {
        $many = array_fill_keys(array_map(fn (int $i) => "src/A{$i}.php", range(1, 300)), '');
        $this->assertRefused($this->zip([...$this->plugin('sample'), ...$many], 'sample'), 'too large');
        $this->assertRefused($this->zip(['noodle.json' => random_bytes(5 * 1024 ** 2)], 'sample'), 'too large');
        // Small as a zip, large when it is unpacked.
        $this->assertRefused($this->zip(['a.php' => str_repeat('a', 11 * 1024 ** 2), 'b.php' => str_repeat('b', 11 * 1024 ** 2)], 'sample'), 'too large');
    }

    public function test_a_zip_that_lies_about_its_size_is_refused(): void
    {
        $path = $this->zip(['a.php' => str_repeat('a', 30 * 1024 ** 2)], 'sample');
        $real = pack('V', 30 * 1024 ** 2);
        $zip = File::get($path);
        $this->assertSame(2, substr_count($zip, $real)); // in front of the file and in the list at the end

        foreach ([1, 100] as $lie) {
            File::put($path, str_replace($real, pack('V', $lie), $zip));
            $before = memory_get_peak_usage();

            try {
                Package::open($path);
                $this->fail('It was accepted.');
            } catch (BadAddon) {
                $this->assertLessThan(60 * 1024 ** 2, memory_get_peak_usage() - $before);
            }
        }
    }

    public function test_a_file_that_is_no_zip_or_is_damaged_is_refused(): void
    {
        File::put($path = "{$this->temp}/a.zip", 'hello');
        $this->assertRefused($path, 'cannot be opened as a zip');

        $good = File::get($this->zip(['noodle.json' => json_encode(range(1, 5000))], 'sample'));
        File::put($path, substr($good, 0, 200).str_repeat("\0", 50).substr($good, 250));
        $this->assertRefused($path, 'damaged');
    }

    public function test_one_changed_byte_gives_another_sum(): void
    {
        $files = $this->plugin('sample');
        $this->assertTrue(Package::open($this->publish('sample', $files))->published());

        foreach ([
            [...$files, 'src/Kind.php' => $files['src/Kind.php'].' '],
            [...$files, 'src/Extra.php' => ''],
            array_diff_key($files, ['README.md' => true]),
            [...$files, 'LICENCE.txt' => $files['LICENSE.txt'], 'LICENSE.txt' => 'mit'],
        ] as $changed) {
            $this->assertFalse(Package::open($this->zip($changed, 'sample'))->published());
        }
    }

    #[DataProvider('badManifests')]
    public function test_a_wrong_noodle_json_is_refused(array $change, array $leaveOut = []): void
    {
        $about = array_diff_key([...json_decode($this->plugin('sample')['noodle.json'], true), ...$change], array_flip($leaveOut));

        $this->assertRefused($this->zip([...$this->plugin('sample'), 'noodle.json' => json_encode($about)], 'sample'), 'This is not a plugin or theme for Noodle');
    }

    /** @return array<string, array{0: array<string, mixed>, 1?: list<string>}> */
    public static function badManifests(): array
    {
        return [
            'another kind' => [['kind' => 'language']],
            'kind as a list' => [['kind' => ['plugin']]],
            'a theme without colours' => [['kind' => 'theme']],
            'a plugin with colours' => [['theme' => []]],
            'an id of another folder' => [['id' => 'other']],
            'an id with digits' => [['id' => 'sample2']],
            'a version of two numbers' => [['version' => '1.0']],
            'a version with a word' => [['version' => '1.0.0-beta']],
            'needs nothing' => [['needs' => '']],
            'a field too many' => [['homepage' => 'https://example.com']],
            'no licence' => [[], ['licence']],
            'a long name' => [['name' => str_repeat('a', 61)]],
            'html in the name' => [['name' => '<b>Sample</b>']],
        ];
    }

    public function test_a_plugin_without_register_php_and_a_zip_without_noodle_json_are_refused(): void
    {
        $files = $this->plugin('sample');

        $this->assertRefused($this->zip(array_diff_key($files, ['register.php' => true]), 'sample'), 'This is not a plugin');
        $this->assertRefused($this->zip(array_diff_key($files, ['noodle.json' => true]), 'sample'), 'This is not a plugin');
        File::put($empty = "{$this->temp}/empty.zip", "PK\5\6".str_repeat("\0", 18));
        $this->assertRefused($empty, 'This is not a plugin');
    }

    public function test_only_noodle_json_of_a_theme_is_kept(): void
    {
        Package::open($this->zip([...$this->theme('calm'), 'evil.php' => '<?php evil();'], 'calm'))->unpack("{$this->temp}/out");

        $this->assertSame(['noodle.json'], array_map(fn ($file) => $file->getFilename(), File::allFiles("{$this->temp}/out", true)));
    }
}
