package workshop

import (
	"context"

	"github.com/jackc/pgx/v5"
)

const kitSourceURL = "https://makerlab.ph/products/makerlab-basic-starter-kit-for-uno-r3-with-tutorial-code-compatible-wi"

func Seed(ctx context.Context, tx pgx.Tx, _ Metadata) error {
	_, err := tx.Exec(ctx, `
        with sample(name,category,part_number,quantity,location,notes) as (values
            ('Arduino Uno R3 CH340','microcontroller','UNO R3 CH340',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Breadboard','tool','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('USB cable','power','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Obstacle avoidance sensor','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Soil humidity sensor','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Sound sensor module','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Water level detection sensor module','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Digit 7-segment display','display','1 digit',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('DHT11 temperature and humidity module','sensor','DHT11',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Passive buzzer','actuator','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Active buzzer','actuator','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('10k ohm potentiometer','passive','10K',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Button switch','passive','',6,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('220 ohm resistor','passive','220R',10,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 30 resistors: 10 each of 220 ohm, 1k ohm, and 10k ohm. https://makerlab.ph/products/makerlab-basic-starter-kit-for-uno-r3-with-tutorial-code-compatible-wi'),
            ('1k ohm resistor','passive','1K',10,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 30 resistors: 10 each of 220 ohm, 1k ohm, and 10k ohm. https://makerlab.ph/products/makerlab-basic-starter-kit-for-uno-r3-with-tutorial-code-compatible-wi'),
            ('10k ohm resistor','passive','10K',10,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 30 resistors: 10 each of 220 ohm, 1k ohm, and 10k ohm. https://makerlab.ph/products/makerlab-basic-starter-kit-for-uno-r3-with-tutorial-code-compatible-wi'),
            ('M-M Dupont wire','tool','Male to male',10,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Photoresistor','sensor','LDR',2,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Tilt switch','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Thermistor','sensor','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('RGB LED','passive','',1,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C.'),
            ('Yellow LED','passive','5 mm',5,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 15 LEDs: 5 each of yellow, red, and green.'),
            ('Red LED','passive','5 mm',5,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 15 LEDs: 5 each of yellow, red, and green.'),
            ('Green LED','passive','5 mm',5,'Makerlab kit', 'From Makerlab Basic Starter Kit for Uno R3 Set C. Equal split assumed for the listed 15 LEDs: 5 each of yellow, red, and green.')
        ), added as (
            insert into public.components (name,category,manufacturer,part_number,notes)
            select name,category,'Makerlab',part_number,notes from sample returning id,name
        )
        insert into public.component_stock (component_id,quantity,location)
        select added.id,sample.quantity,sample.location from added join sample using (name);

        insert into public.projects (title,description,difficulty,notes,diagram) values (
            'Blink an LED',
            'Use the Uno to blink a red LED through a 220 ohm series resistor.',
            'beginner',
            'The parts are listed for planning. Take them from stock when you start building.',
            '{"version":1,"author":"Tinkerbin","editor":"wokwi","parts":[{"id":"uno","type":"wokwi-arduino-uno","top":0,"left":0},{"id":"r1","type":"wokwi-resistor","top":-24,"left":305,"attrs":{"value":"220"}},{"id":"led1","type":"wokwi-led","top":-40,"left":380,"attrs":{"color":"red"}}],"connections":[["uno:13","r1:1","green",[]],["r1:2","led1:A","red",[]],["led1:C","uno:GND.1","black",[]]]}'
        ), (
            'Hold to Light the Built-in LED',
            'Hold a pushbutton to light the Uno built-in LED. The diagram wires D2 and ground to opposite button contacts.',
            'beginner',
            'Mount the button across the breadboard center trench. Connect Uno D2 to button contact 1.l and Uno GND to opposite contact 2.l. INPUT_PULLUP reads HIGH while the button is open and LOW while it is held. The USB cable powers the Uno.',
            '{"version":1,"author":"Tinkerbin","editor":"wokwi","parts":[{"id":"uno","type":"wokwi-arduino-uno","top":60,"left":-230},{"id":"bb","type":"wokwi-breadboard","top":35,"left":225},{"id":"button","type":"wokwi-pushbutton","top":115,"left":395,"attrs":{"color":"green"}}],"connections":[["uno:2","button:1.l","green",[]],["uno:GND.1","button:2.l","black",[]]]}'
        );

        with project_parts(project_title,component_name,quantity) as (values
            ('Blink an LED','Arduino Uno R3 CH340',1),
            ('Blink an LED','Red LED',1),
            ('Blink an LED','220 ohm resistor',1),
            ('Hold to Light the Built-in LED','Arduino Uno R3 CH340',1),
            ('Hold to Light the Built-in LED','Breadboard',1),
            ('Hold to Light the Built-in LED','USB cable',1),
            ('Hold to Light the Built-in LED','Button switch',1),
            ('Hold to Light the Built-in LED','M-M Dupont wire',2)
        )
        insert into public.project_parts (project_id,component_id,name,quantity_needed)
        select projects.id,components.id,components.name,project_parts.quantity
        from project_parts
        join public.projects on projects.title=project_parts.project_title
        join public.components on components.name=project_parts.component_name;

		insert into public.project_files (project_id,path,content,is_main)
		select id,'sketch.ino', $sample_code$void setup() {
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, HIGH);
  delay(500);
  digitalWrite(13, LOW);
  delay(500);
}
$sample_code$,true
        from public.projects where title='Blink an LED';

        insert into public.project_files (project_id,path,content,is_main)
		select id,'held_button_led.ino', $sample_code$const int buttonPin = 2;
const int ledPin = LED_BUILTIN;

void setup() {
  pinMode(buttonPin, INPUT_PULLUP);
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, digitalRead(buttonPin) == LOW ? HIGH : LOW);
}
$sample_code$,true
        from public.projects where title='Hold to Light the Built-in LED';
	`)
	if err != nil {
		return err
	}
	return seedDrawings(ctx, tx)
}
