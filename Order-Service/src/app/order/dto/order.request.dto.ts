import {Type} from "class-transformer";
import {
    ArrayMinSize,
    IsEnum,
    IsInt,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    ValidateNested,
} from "class-validator";
import {OrderStatus, PaymentMethod} from "../enums";

export class OrderItemInputDTO {
    @IsInt()
    @Min(1)
    @Type(() => Number)
    productId!: number;

    @IsInt()
    @Min(1)
    @Max(50)
    @Type(() => Number)
    quantity!: number;
}

export class CreateOrderRequestDTO {
    @IsInt()
    @Min(1)
    @Type(() => Number)
    branchId!: number;

    @IsInt()
    @Min(1)
    @Type(() => Number)
    customerAddressId!: number;

    @IsEnum(PaymentMethod)
    paymentMethod!: PaymentMethod;

    @ArrayMinSize(1)
    @ValidateNested({each: true})
    @Type(() => OrderItemInputDTO)
    items!: OrderItemInputDTO[];
}

export class UpdateOrderStatusRequestDTO {
    @IsEnum(OrderStatus)
    status!: OrderStatus;

    @IsOptional()
    @IsString()
    @MaxLength(500)
    reason?: string;
}
