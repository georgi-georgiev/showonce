---
name: httpbin-pizza-order
description: Fill in and submit the httpbin pizza order form (a harmless test form that echoes what it receives).
---

# Pizza order form

Fills the order form at httpbin.org with a customer, a size, optional toppings and delivery instructions, then submits it.
The form only echoes the submission back, so it is safe to run. Submitting is treated as a payment-style action and asks for confirmation.

```yaml skill
version: 1
allowedOrigins: ["https://httpbin.org"]
params:
  - name: customer_name
    type: string
    description: Customer name
    required: true
    example: Ada Lovelace
  - name: telephone
    type: string
    description: Telephone number
    required: true
    example: "5550101"
  - name: email
    type: string
    description: E-mail address
    required: true
    example: ada@example.com
  - name: pizza_size
    type: enum
    options: [Small, Medium, Large]
    description: Pizza size
    required: true
    example: Medium
  - name: extra_cheese
    type: boolean
    description: Add extra cheese
    required: false
    example: "true"
  - name: mushroom
    type: boolean
    description: Add mushrooms
    required: false
    example: "true"
  - name: delivery_instructions
    type: string
    description: Notes for the courier
    required: true
    example: Ring the bell twice
steps:
  - id: s1
    action: navigate
    description: Open the order form
    url: https://httpbin.org/forms/post
  - id: s2
    action: type
    description: Enter the customer name
    target: { role: textbox, name: "Customer name:" }
    value: "{{customer_name}}"
  - id: s3
    action: type
    description: Enter the telephone number
    target: { role: textbox, name: "Telephone:" }
    value: "{{telephone}}"
  - id: s4
    action: type
    description: Enter the e-mail address
    target: { role: textbox, name: "E-mail address:" }
    value: "{{email}}"
  - id: s5
    action: click
    description: Choose the size
    target: { role: radio, name: "{{pizza_size}}" }
  - id: s6
    action: click
    description: Tick extra cheese
    when: extra_cheese
    target: { role: checkbox, name: Extra Cheese }
  - id: s7
    action: click
    description: Tick mushrooms
    when: mushroom
    target: { role: checkbox, name: Mushroom }
  - id: s8
    action: type
    description: Enter the delivery instructions
    target: { role: textbox, name: "Delivery instructions:" }
    value: "{{delivery_instructions}}"
  - id: s9
    action: click
    description: Submit the order
    target: { role: button, name: Submit order }
    risk: payment
checkpoints:
  - id: c1
    after: s9
    description: The form response page is shown
    assert: { kind: url_matches, pattern: "/post" }
    timeoutMs: 10000
  - id: c2
    after: s9
    description: The response echoes the customer name
    assert: { kind: text_visible, text: "{{customer_name}}" }
    timeoutMs: 10000
```
