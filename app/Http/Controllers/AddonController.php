<?php

namespace App\Http\Controllers;

use App\Addons\Addons;
use App\Addons\BadAddon;
use App\Addons\Installer;
use App\Backups\SiteBackup;
use App\Concerns\PasswordValidationRules;
use Closure;
use Illuminate\Contracts\View\View;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Date;
use Illuminate\Validation\Rule;

/** The page Add-ons. Plain forms and no Livewire, because the address of a Livewire action loads the plugins. */
class AddonController extends Controller
{
    use PasswordValidationRules;

    private const array ACTIONS = ['on', 'off', 'update', 'remove'];

    /** With ?do=off&addon=levels in the address it asks about that one instead. */
    public function index(Request $request): View
    {
        $addons = collect(Addons::all());
        $one = $addons->firstWhere('id', $request->query('addon'));
        $do = $request->query('do');

        return view('addons.index', [
            'addons' => $addons,
            'unreadable' => Addons::state() === null,
            'do' => $one && in_array($do, self::ACTIONS, true) ? $do : null,
            'one' => $one,
            'activities' => $one && in_array($do, ['off', 'remove'], true) ? Addons::activities($one['id']) : 0,
            'backup' => $do === 'remove' && ($made = SiteBackup::latest()) ? Date::createFromTimestamp($made) : null,
        ]);
    }

    public function install(Request $request): RedirectResponse
    {
        $request->validate([
            'file' => ['required', 'file', 'max:5120'],
            'password' => $this->currentPasswordRules(),
        ], [
            'file.required' => __('Choose the zip file first.'),
            'file.max' => __('This file is too large to be a plugin or theme for Noodle. Choose a zip whose name starts with plugin- or theme-.'),
            'file.uploaded' => __('The file did not arrive. Try again.'),
        ]);

        return $this->attempt(function () use ($request): string {
            $new = Installer::install($request->file('file')->getRealPath());

            return match (true) {
                $new['before'] !== null => __(':name is now version :version.', $this->words($new)),
                $new['kind'] === 'theme' => __(':name is installed. Choose "Use this theme" to give the site its look.', $this->words($new)),
                default => __(':name is installed and on.', $this->words($new)),
            };
        });
    }

    public function change(Request $request, string $addon, string $do): RedirectResponse
    {
        $about = collect(Addons::all())->firstWhere('id', $addon) ?? abort(404);
        $withData = $request->boolean('data');
        $request->validate([
            'password' => $this->currentPasswordRules(),
            'confirm' => $withData ? ['required', Rule::in([$addon])] : [],
        ], ['confirm.*' => __('Type :id here to delete the data. Nothing was changed.', ['id' => $addon])]);

        return $this->attempt(function () use ($about, $do, $withData): string {
            match ($do) {
                'on' => Installer::turnOn($about['id']),
                'off' => Installer::turnOff($about['id']),
                default => Installer::remove($about['id'], $withData),
            };

            return match (true) {
                $do === 'remove' => __(':name is removed.', $this->words($about)),
                $about['kind'] === 'theme' => $do === 'on' ? __('The site now uses :name.', $this->words($about)) : __('The site has the look of Noodle again.'),
                default => $do === 'on' ? __(':name is on.', $this->words($about)) : __(':name is off.', $this->words($about)),
            };
        });
    }

    /** @param  Closure(): string  $change  gives what to tell the administrator */
    private function attempt(Closure $change): RedirectResponse
    {
        try {
            return to_route('admin.addons')->with('status', $change());
        } catch (BadAddon $e) {
            return back()->withErrors(['addon' => $e->getMessage()]);
        }
    }

    /**
     * @param  array<string, mixed>  $about
     * @return array{name: string, version: string}
     */
    private function words(array $about): array
    {
        return ['name' => $about['name'], 'version' => $about['version']];
    }
}
