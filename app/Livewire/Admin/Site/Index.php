<?php

namespace App\Livewire\Admin\Site;

use App\Models\SitePolicy;
use App\Settings\SecurityChecks;
use App\Settings\Settings;
use App\Settings\SettingsRegistry;
use App\Support\Navigation;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;
use Livewire\Attributes\Title;
use Livewire\Attributes\Url;
use Livewire\Component;

/**
 * Site administration: tabs of links, and a search over them and over every setting.
 * The links are the 'admin' entries of every register.php; an entry may carry `params` for its route.
 */
#[Title('Site administration')]
class Index extends Component
{
    /** Tabs a module names that are not here come after these. */
    private const TABS = ['General', 'Users', 'Courses', 'Grades', 'Plugins', 'Appearance', 'Server', 'Reports'];

    #[Url(except: '')]
    public string $tab = '';

    #[Url(as: 'q', except: '')]
    public string $search = '';

    public function boot(): void
    {
        abort_unless(Auth::user()->managesSite(), 404);
    }

    public function render(): View
    {
        $links = collect(Navigation::admin(Auth::user()))->map(fn (array $item) => [
            ...$item,
            'url' => route($item['route'], $item['params'] ?? []),
        ]);
        $tabs = collect(self::TABS)->merge($links->pluck('tab'))->unique()
            ->filter(fn (string $tab) => $links->contains('tab', $tab))->values();
        $current = $tabs->first(fn (string $tab) => strcasecmp($tab, $this->tab) === 0) ?? $tabs->first();
        $searching = trim($this->search) !== '';

        return view('livewire.admin.site.index', [
            'tabs' => $tabs->map(fn (string $tab) => [
                'label' => __($tab),
                'url' => route('admin.index', ['tab' => strtolower($tab)]),
                'current' => ! $searching && $tab === $current,
            ]),
            'current' => $current,
            'groups' => $links->where('tab', $current)->groupBy('group'),
            'notices' => ! $searching && $current === $tabs->first() && Gate::allows('manage-settings') ? $this->notices() : null,
            'pages' => $searching ? $this->matchingPages($links) : null,
            'settings' => $searching && Gate::allows('manage-settings') ? SettingsRegistry::search($this->search) : [],
            'registry' => $searching ? SettingsRegistry::pages() : [],
        ])->layoutData(['wide' => true]);
    }

    /**
     * @param  Collection<int, array<string, mixed>>  $links
     * @return Collection<int, array<string, mixed>>
     */
    private function matchingPages(Collection $links): Collection
    {
        return $links->filter(fn (array $item) => SettingsRegistry::matches($this->search, __($item['label']).' '.__($item['group'])))->values();
    }

    /** @return list<array{tone: string, title: string, text: string, url: ?string}> */
    private function notices(): array
    {
        $notices = [];
        $link = fn (string $route, array $params = []) => Route::has($route) ? route($route, $params) : null;

        if (Settings::get('maintenance_mode')) {
            $notices[] = ['tone' => 'warning', 'title' => __('Maintenance mode'), 'text' => __('It is on. Only administrators can use the site.'), 'url' => $link('admin.settings.page', ['maintenance'])];
        }

        foreach (SecurityChecks::failing() as $check) {
            $notices[] = [
                'tone' => $check['status'] === 'critical' ? 'danger' : 'warning',
                'title' => $check['title'],
                'text' => $check['detail'],
                'url' => $check['url'] ?? $link('admin.security'),
            ];
        }

        if ($requests = DB::table('data_requests')->where('status', 'pending')->count()) {
            $notices[] = ['tone' => 'info', 'title' => __('Data requests'), 'text' => trans_choice('{1} :count data request is waiting for an answer.|[2,*] :count data requests are waiting for an answer.', $requests), 'url' => $link('admin.data-requests')];
        }

        if ($drafts = SitePolicy::where('status', 'draft')->count()) {
            $notices[] = ['tone' => 'info', 'title' => __('Policies'), 'text' => trans_choice('{1} :count policy is a draft, so nobody is asked to agree to it.|[2,*] :count policies are drafts, so nobody is asked to agree to them.', $drafts), 'url' => $link('admin.policies')];
        }

        return $notices;
    }
}
