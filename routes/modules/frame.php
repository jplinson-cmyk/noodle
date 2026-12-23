<?php

use App\Support\EditMode;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// It only shows or hides controls. Every action still checks its own policy.
Route::post('edit-mode', function (Request $request) {
    EditMode::put($request->validate(['on' => 'required|boolean'])['on'] == 1);

    return back(fallback: route('dashboard'));
})->name('edit-mode.update');
