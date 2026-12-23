<?php

use Illuminate\Support\Facades\Route;

Route::view('/', 'welcome')->name('home');

// An address that does not exist: as a route it has the session, so signed-in people keep the top bar.
Route::fallback(fn () => abort(404));

require __DIR__.'/settings.php';
