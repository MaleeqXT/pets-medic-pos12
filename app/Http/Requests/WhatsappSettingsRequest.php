<?php

namespace App\Http\Requests;

use App\Services\WhatsApp\MessageTemplate;
use Illuminate\Foundation\Http\FormRequest;

class WhatsappSettingsRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true; // WhatsappController::actor
    }

    public function rules(): array
    {
        return [
            'mode' => ['required', 'in:free,api'],
            'enabled' => ['required', 'boolean'],
            'frequency' => ['required', 'in:monthly,weekly,dates'],
            'send_day' => ['required', 'integer', 'between:1,31'],
            'weekday' => ['required', 'integer', 'between:1,7'],
            'dates' => ['present', 'array', 'max:60', 'required_if:frequency,dates'],
            'dates.*' => ['date_format:Y-m-d H:i'],
            'send_time' => ['required', 'date_format:H:i'],
            'store_name' => ['required', 'string', 'max:60'],
            'country_code' => ['required', 'regex:/\A[1-9]\d{0,3}\z/'],
            'language' => ['required', 'in:en,en_US,en_GB,ur'],
            'template_name' => ['nullable', 'regex:/\A[a-z0-9_]{1,120}\z/'],
            'message' => ['required', 'string', 'max:1000'],
        ];
    }

    public function messages(): array
    {
        return [
            'dates.required_if' => 'Choose at least one date.',
            'template_name.regex' => 'The template name has small letters, numbers and _ only.',
            'country_code.regex' => 'The country code is a number like 92.',
        ];
    }

    protected function passedValidation(): void
    {
        MessageTemplate::check($this->input('message'), $this->input('mode') === 'api');
    }
}
