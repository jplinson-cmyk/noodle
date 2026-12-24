<?php

use App\Http\Controllers\AddonController;
use Illuminate\Support\Facades\Route;

Route::controller(AddonController::class)->middleware('can:manage-settings')->group(function (): void {
    Route::get('/admin/addons', 'index')->name('admin.addons');
    Route::post('/admin/addons', 'install')->middleware('throttle:20,1')->name('admin.addons.install');
    Route::post('/admin/addons/{addon}/{do}', 'change')->middleware('throttle:20,1')
        ->where('addon', '[a-z]{3,20}')->whereIn('do', ['on', 'off', 'remove'])->name('admin.addons.change');
});
