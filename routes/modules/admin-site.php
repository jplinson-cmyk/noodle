<?php

use App\Audit\Events;
use App\Livewire\Admin\Site\ConfigChanges;
use App\Livewire\Admin\Site\Index;
use App\Livewire\Admin\Site\Plugins;
use App\Livewire\Admin\Site\SecurityReport;
use App\Livewire\Admin\SiteSettings;
use App\Settings\SiteImages;
use Illuminate\Support\Facades\Route;

Route::livewire('/admin', Index::class)->name('admin.index');
Route::livewire('/admin/settings/{page}', SiteSettings::class)->name('admin.settings.page');
Route::livewire('/admin/activity-types', Plugins::class)->name('admin.plugins');
Route::livewire('/admin/setting-changes', ConfigChanges::class)->name('admin.config-changes');
Route::livewire('/admin/security-checks', SecurityReport::class)->name('admin.security');
Route::get('/admin/audit/export', [Events::class, 'export'])->middleware('throttle:download')->name('admin.audit.export');

// The log in page shows these, so they need no account and no session.
Route::get('/site-images/{key}', [SiteImages::class, 'response'])->withoutMiddleware(['web', 'auth', 'verified', 'active'])->name('site.image');
