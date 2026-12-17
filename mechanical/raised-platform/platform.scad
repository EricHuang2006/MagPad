// MagPad sliding platform. All dimensions in mm.
// Vertical distances in the assembled setup. Measure PCB top above the supporting table.
board_to_surface = 60;
table_to_board = 6;  // provisional until measured on the actual setup
deck_height = table_to_board + board_to_surface;
deck_width = 136;
deck_depth = 90;
deck_thickness = 4;
grid_pitch = 15;
// true puts the sliding face against the print bed.
print_orientation = true;

corner_radius = 5;
leg_width = 10;
root_width = 16;
leg_inset = 9;
flare_height = 4;
mark_depth = 0.4;
eps = 0.02;
$fn = 32;

assert(deck_height > deck_thickness + flare_height + 1);
assert(grid_pitch > 3 && mark_depth < deck_thickness);
assert(min(deck_width, deck_depth) >= 4*grid_pitch + 12);
assert(leg_inset >= root_width/2);

module rounded_rect(w, d, r) {
    offset(r=r) square([w-2*r,d-2*r], center=true);
}

module foot() {
    underside = deck_height - deck_thickness;
    linear_extrude(height=underside - flare_height + eps)
        rounded_rect(leg_width, leg_width, 2);
    hull() {
        translate([0,0,underside-flare_height])
            linear_extrude(height=eps) rounded_rect(leg_width, leg_width, 2);
        translate([0,0,underside])
            linear_extrude(height=eps) rounded_rect(root_width, root_width, 3);
    }
}

module reference_marks() {
    for (i=[-2:2], j=[-2:2]) {
        translate([i*grid_pitch,j*grid_pitch,deck_height-mark_depth])
            linear_extrude(height=mark_depth+eps)
                if (i==0 && j==0) {
                    square([4,1],center=true);
                    square([1,4],center=true);
                } else {
                    circle(d=1.6);
                }
    }
}

module platform() {
    difference() {
        union() {
            translate([0,0,deck_height-deck_thickness])
                linear_extrude(height=deck_thickness)
                    rounded_rect(deck_width,deck_depth,corner_radius);
            for (sx=[-1,1], sy=[-1,1])
                translate([sx*(deck_width/2-leg_inset),sy*(deck_depth/2-leg_inset),0])
                    foot();
        }
        reference_marks();
    }
}

if (print_orientation)
    translate([0,0,deck_height]) rotate([180,0,0]) platform();
else
    platform();
