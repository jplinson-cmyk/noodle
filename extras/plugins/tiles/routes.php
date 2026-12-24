<?php

use Addons\Tiles\Livewire\Settings;
use Illuminate\Support\Facades\Route;

Route::livewire('courses/{course}', Settings::class)->name('settings');
