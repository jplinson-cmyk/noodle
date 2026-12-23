<?php

use App\Http\Controllers\FileController;
use Illuminate\Support\Facades\Route;

Route::get('files/{file}', [FileController::class, 'show'])->name('files.show');
